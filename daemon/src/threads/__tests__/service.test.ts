import {
  ThreadService,
  ThreadError,
  type LiveSession,
  type ThreadServiceDeps,
  type SpawnRequest,
} from '../service';
import { ThreadStore } from '../store';
import { ProjectResolver } from '../projects';
import * as os from 'os';

function setup(over: Partial<ThreadServiceDeps> = {}) {
  let now = 1_000_000;
  const live: LiveSession[] = [
    { name: 'main', cwd: '/src/guyde', agent: 'codex', profileId: 'guyde', status: 'idle' },
    { name: 'claudey', cwd: '/src/other', agent: 'claude', status: 'idle' },
  ];
  const convIds: Record<string, string> = { main: 'conv-main' };
  const friendly: Record<string, string> = {};
  const spawns: SpawnRequest[] = [];
  const store = new ThreadStore(os.tmpdir(), { persistent: false });
  const projects = new ProjectResolver(async (cwd) =>
    cwd.startsWith('/src/guyde') ? { toplevel: '/src/guyde', commonDir: '/src/guyde/.git' } : null
  );
  const deps: ThreadServiceDeps = {
    store,
    projects,
    resolveCaller: async (h) =>
      h?.pid === 42 ? { sessionName: 'main', via: 'pid' } : { sessionName: null, via: 'none' },
    liveSessions: async () => live,
    conversationIdFor: (n) => convIds[n] ?? null,
    sessionForConversation: (id) => Object.keys(convIds).find((k) => convIds[k] === id) ?? null,
    friendlyName: (n) => friendly[n],
    setFriendlyName: (n, t) => {
      friendly[n] = t;
    },
    permissionModeFor: () => 'bypassPermissions',
    sessionExists: async (n) => live.some((s) => s.name === n),
    generateSessionName: () => 'guyde-child',
    dirExists: () => true,
    isCwdAllowed: (d) => d.startsWith('/src'),
    spawn: async (req) => {
      spawns.push(req);
      live.push({
        name: req.sessionName,
        cwd: req.cwd,
        agent: 'codex',
        profileId: req.profileId,
        status: 'working',
      });
      convIds[req.sessionName] = `conv-${req.sessionName}`;
      return { ok: true, promptSent: true };
    },
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
    ...over,
  };
  const svc = new ThreadService(deps);
  return { svc, live, convIds, friendly, spawns, store, advance: (ms: number) => (now += ms) };
}

const caller = { pid: 42 };

describe('ThreadService', () => {
  it('lists projects with the caller project first and marked', async () => {
    const { svc } = setup();
    const r = await svc.listProjects(caller);
    expect(r.caller).toMatchObject({
      sessionName: 'main',
      via: 'pid',
      threadId: 'conv-main',
      profileId: 'guyde',
    });
    expect(r.projects[0]).toMatchObject({
      name: 'guyde',
      isCurrent: true,
      isGit: true,
      sourceFolder: '/src/guyde',
    });
    expect(r.projects.find((p) => p.name === 'other')?.isCurrent).toBe(false);
  });

  it('creates a child with the caller profile and permission mode, as a child of the caller', async () => {
    const { svc, spawns, friendly } = setup();
    const r = await svc.createThread({
      caller,
      prompt: 'do it',
      commandRoot: '/src/guyde/sub',
      title: 'Task A',
    });
    expect(r.result).toBe('created');
    expect(spawns).toHaveLength(1);
    expect(spawns[0]).toMatchObject({
      cwd: '/src/guyde/sub',
      prompt: 'do it',
      profileId: 'guyde',
      permissionMode: 'bypassPermissions',
    });
    expect(r.thread).toMatchObject({
      threadId: 'conv-guyde-child',
      title: 'Task A',
      parentSessionName: 'main',
      parentThreadId: 'conv-main',
      projectName: 'guyde',
      pending: false,
    });
    expect(friendly['guyde-child']).toBe('Task A');
    expect(svc.sessionInfo('guyde-child')).toMatchObject({
      parentId: 'main',
      title: 'Task A',
      projectName: 'guyde',
    });
  });

  it('never double-spawns the same title + folder', async () => {
    const { svc, spawns } = setup();
    await svc.createThread({ caller, prompt: 'p', commandRoot: '/src/guyde', title: 'Task A' });
    const again = await svc.createThread({
      caller,
      prompt: 'p2',
      commandRoot: '/src/guyde',
      title: 'task a',
    });
    expect(again.result).toBe('existing');
    expect(spawns).toHaveLength(1);
  });

  it('a concurrent identical request shares the in-flight creation', async () => {
    const { svc, spawns } = setup();
    const [a, b] = await Promise.all([
      svc.createThread({ caller, prompt: 'p', commandRoot: '/src/guyde', title: 'T' }),
      svc.createThread({ caller, prompt: 'p', commandRoot: '/src/guyde', title: 'T' }),
    ]);
    expect(spawns).toHaveLength(1);
    expect([a.result, b.result].sort()).toEqual(['created', 'existing']);
  });

  it('returns pending when the thread id does not resolve, and a retry does not respawn', async () => {
    const t = setup({
      spawn: async (req) => {
        t.spawns.push(req);
        t.live.push({ name: req.sessionName, cwd: req.cwd, agent: 'codex', status: 'working' });
        return { ok: true, promptSent: true };
      },
    });
    const r = await t.svc.createThread({
      caller,
      prompt: 'p',
      commandRoot: '/src/guyde',
      title: 'Slow',
      waitMs: 2000,
    });
    expect(r.result).toBe('pending');
    expect(r.thread.pending).toBe(true);
    expect(r.thread.id).toBe('tmux:guyde-child');
    const list = await t.svc.listThreads({ caller });
    expect(list.pendingCreations.map((x) => x.sessionName)).toEqual(['guyde-child']);
    const retry = await t.svc.createThread({
      caller,
      prompt: 'p',
      commandRoot: '/src/guyde',
      title: 'Slow',
    });
    expect(retry.result).toBe('existing');
    expect(t.spawns).toHaveLength(1);
    // id shows up later: list reconciles it
    t.convIds['guyde-child'] = 'conv-late';
    const after = await t.svc.listThreads({ caller });
    expect(after.threads.find((x) => x.sessionName === 'guyde-child')).toMatchObject({
      threadId: 'conv-late',
      pending: false,
    });
  });

  it('records a pending creation before spawning', async () => {
    let seen: unknown;
    const t = setup({
      spawn: async () => {
        seen = t.store.get('guyde-child')?.state;
        return { ok: false, error: 'boom' };
      },
    });
    await expect(
      t.svc.createThread({ caller, prompt: 'p', commandRoot: '/src/guyde', title: 'X' })
    ).rejects.toThrow(ThreadError);
    expect(seen).toBe('spawning');
    expect(t.store.get('guyde-child')).toMatchObject({ state: 'failed', error: 'boom' });
    const list = await t.svc.listThreads({ caller });
    expect(list.threads.find((x) => x.sessionName === 'guyde-child')?.status).toBe('failed');
  });

  it('lists live codex sessions and archived records, not claude sessions', async () => {
    const t = setup();
    await t.svc.createThread({ caller, prompt: 'p', commandRoot: '/src/guyde', title: 'Gone' });
    t.live.splice(
      t.live.findIndex((s) => s.name === 'guyde-child'),
      1
    );
    const r = await t.svc.listThreads({ caller });
    const names = r.threads.map((x) => x.sessionName).sort();
    expect(names).toEqual(['guyde-child', 'main']);
    expect(r.threads.find((x) => x.sessionName === 'guyde-child')).toMatchObject({
      archived: true,
      status: 'archived',
      title: 'Gone',
    });
    expect(r.threads.find((x) => x.sessionName === 'main')?.isCaller).toBe(true);
    const noArch = await t.svc.listThreads({ caller, includeArchived: false });
    expect(noArch.threads.map((x) => x.sessionName)).toEqual(['main']);
  });

  it('filters by project and rejects an unknown one', async () => {
    const t = setup();
    const r = await t.svc.listThreads({ caller, project: 'guyde', agent: 'all' });
    expect(r.threads.map((x) => x.sessionName)).toEqual(['main']);
    await expect(t.svc.listThreads({ caller, project: 'nope' })).rejects.toMatchObject({
      code: 'unknown_project',
    });
  });

  it('sets a title by thread id and by tmux: id', async () => {
    const t = setup();
    const th = await t.svc.setTitle(caller, 'conv-main', 'Main chat');
    expect(th).toMatchObject({ sessionName: 'main', title: 'Main chat', titleSet: true });
    expect(t.friendly.main).toBe('Main chat');
    await t.svc.setTitle(caller, 'tmux:main', 'Renamed');
    expect(t.store.get('main')?.title).toBe('Renamed');
    await expect(t.svc.setTitle(caller, 'nope', 'x')).rejects.toMatchObject({
      code: 'unknown_thread',
    });
  });

  it('validates the folder', async () => {
    const t = setup();
    await expect(
      t.svc.createThread({ caller, prompt: 'p', commandRoot: 'rel/path' })
    ).rejects.toMatchObject({ code: 'invalid_cwd' });
    await expect(
      t.svc.createThread({ caller, prompt: 'p', commandRoot: '/etc' })
    ).rejects.toMatchObject({ code: 'invalid_cwd' });
    await expect(t.svc.createThread({ caller, prompt: '' })).rejects.toMatchObject({
      code: 'invalid_payload',
    });
  });

  it('reports model as an ignored setting', async () => {
    const t = setup();
    const r = await t.svc.createThread({
      caller,
      prompt: 'p',
      commandRoot: '/src/guyde',
      title: 'M',
      model: 'gpt-x',
    });
    expect(r.ignoredSettings).toEqual(['model']);
  });
});

it('prefers a verified rollout over an inherited pane and rejects stale hints', async () => {
  const { svc } = setup({ resolveCaller: async () => ({ sessionName: 'claudey', via: 'pane' }) });
  expect((await svc.listThreads({ caller: { threadId: 'conv-main' } })).caller.sessionName).toBe(
    'main'
  );
  expect((await svc.listThreads({ caller: { threadId: 'old' } })).caller.sessionName).toBeNull();
});

it('says what a waiting thread waits for, and only while it waits', async () => {
  const row = (name: string, extra: Partial<LiveSession>): LiveSession => ({
    name,
    cwd: '/src/guyde',
    agent: 'codex',
    status: 'waiting',
    ...extra,
  });
  const { svc } = setup({
    liveSessions: async () => [
      row('blocked', { promptKind: 'approval' }),
      row('free', {}),
      row('busy', { status: 'working', promptKind: 'approval' }),
    ],
  });
  const { threads } = await svc.listThreads();
  expect(Object.fromEntries(threads.map((t) => [t.sessionName, t.waitingFor]))).toEqual({
    blocked: 'approval',
    free: 'input',
    busy: undefined,
  });
});
