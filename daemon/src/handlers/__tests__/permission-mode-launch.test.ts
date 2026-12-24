/** permissionMode on create / scaffold / recreate / switch, and the folder's bypass default. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { registerPermissionModeHandlers } from '../permission-mode';
import { registerSessionHandlers } from '../session';
import { registerTmuxHandlers } from '../tmux';
import type { HandlerContext } from '../../handler-context';
import type { TmuxSessionConfig } from '../../types';

jest.mock('../../project-dirs/recents', () => ({
  getRecentDirsStore: () => ({ record: async () => undefined }),
}));

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pml-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function makeCtx(saved?: Partial<TmuxSessionConfig>, exists = false) {
  const sent: Array<{ success: boolean; error?: string; payload?: unknown }> = [];
  const created: Array<Record<string, unknown>> = [];
  const configs = new Map<string, TmuxSessionConfig>();
  if (saved)
    configs.set('s', { name: 's', workingDir: dir, startCli: true, lastUsed: 1, ...saved });
  const store = jest.fn();
  const ctx = {
    send: (_ws: unknown, m: never) => sent.push(m),
    broadcast: jest.fn(),
    storeTmuxSessionConfig: store,
    tmuxSessionConfigs: configs,
    sessionNameStore: { get: () => undefined, set: jest.fn() },
    tmux: {
      generateSessionName: () => 's',
      sessionExists: async () => exists,
      tagSession: async () => undefined,
      listSessions: async () => [{ name: 's', workingDir: dir }],
      createSession: async (_n: string, _d: string, _c: boolean, opts = {}) => {
        created.push(opts);
        return { success: true };
      },
      capturePane: async () => '› Ask Codex to do anything\n ? for shortcuts',
    },
    injector: {
      setActiveSession: jest.fn(),
      getActiveSession: () => 's',
      capturePaneContent: async () => '',
      sendInput: jest.fn(),
    },
    watcher: {
      agentFor: () => ({ id: 'claude' }),
      getSessions: () => [],
      getActiveSessionId: () => 's',
      getConversationInfo: () => ({ projectPath: dir }),
      getTmuxSessionForConversation: () => null,
      clearActiveSession: jest.fn(),
      markSessionAsNew: jest.fn(),
      noteSessionAgent: jest.fn(),
      refreshTmuxPaths: async () => undefined,
      getCodexHome: () => dir,
    },
  } as unknown as HandlerContext;
  return { ctx, sent, created, store, h: registerTmuxHandlers(ctx) };
}
const client = { id: 'c', ws: {}, isLocal: true } as never;

describe('create_tmux_session', () => {
  it.each([
    [undefined, 'bypassPermissions'],
    ['default', undefined],
    ['auto', 'auto'],
    ['manual', 'manual'],
    ['plan', 'plan'],
  ])('permissionMode %s launches and saves %s', async (permissionMode, want) => {
    const c = makeCtx();
    await c.h.create_tmux_session(client, { workingDir: dir, permissionMode }, 'r');
    expect(c.sent[0].success).toBe(true);
    expect(c.created[0].permissionMode).toBe(want);
    expect(c.store.mock.calls[0][3].permissionMode).toBe(want);
  });

  it.each([
    [{ permissionMode: 'auto; id' }],
    [{ permissionMode: 'dontAsk' }],
    [{ permissionMode: 'auto', agent: 'codex' }],
  ])('refuses %j', async (over) => {
    const c = makeCtx();
    await c.h.create_tmux_session(client, { workingDir: dir, ...over }, 'r');
    expect(c.sent[0]).toMatchObject({ success: false, error: expect.stringMatching(/mode/) });
    expect(c.created).toEqual([]);
  });
});

describe('scaffold_open_session', () => {
  beforeEach(() => jest.useFakeTimers()); // the readiness poll never runs
  afterEach(() => jest.useRealTimers());

  it.each([
    [undefined, undefined],
    ['default', undefined],
    ['acceptEdits', 'acceptEdits'],
  ])('Claude, permissionMode %s launches %s', async (permissionMode, want) => {
    const c = makeCtx();
    const p = { workingDir: dir, projectName: 'x', permissionMode };
    await c.h.scaffold_open_session(client, p, 'r');
    expect(c.sent[0].success).toBe(true);
    expect(c.created[0].permissionMode).toBe(want);
    expect(c.store.mock.calls[0][3].permissionMode).toBe(want);
  });

  it('refuses an unknown mode', async () => {
    const c = makeCtx();
    const p = { workingDir: dir, projectName: 'x', permissionMode: 'yolo' };
    await c.h.scaffold_open_session(client, p, 'r');
    expect(c.sent[0].success).toBe(false);
    expect(c.created).toEqual([]);
  });
});

describe('the first message of a scaffolded project (Claude)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const RULE = '─'.repeat(60);
  // Screens of Claude Code 2.1.357.
  const SHELL = 'user@host:/tmp/x$';
  const TRUST =
    ' Do you trust the files in this folder?\n ❯ 1. Yes, I trust this folder\n   2. No, exit\n enter to confirm · esc to cancel';
  const READY = [RULE, '❯ ', RULE, '  ⏸ manual mode on · ? for shortcuts · ← for agents'].join(
    '\n'
  );

  async function run(screen: (s: number) => string, seconds: number) {
    const c = makeCtx();
    let s = 0;
    const send = jest.fn(async (_text: string, _session: string) => ({ ok: true }));
    const keys = jest.fn();
    Object.assign(c.ctx.injector, {
      capturePaneContent: async () => screen(s),
      sendInputDetailed: send,
      sendKeypress: keys,
    });
    await c.h.scaffold_open_session(client, { workingDir: dir, projectName: 'x' }, 'r');
    for (; s < seconds; s++) await jest.advanceTimersByTimeAsync(1000);
    expect(keys).not.toHaveBeenCalled();
    return send;
  }

  it('goes out once the prompt box is there, with the current footer', async () => {
    const send = await run((s) => (s < 3 ? SHELL : READY), 10);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toContain('"x"');
  });

  it('never goes to a shell', async () => {
    expect(await run(() => SHELL, 700)).not.toHaveBeenCalled();
  });

  it('waits for the user to answer the trust prompt, longer than the usual timeout', async () => {
    const send = await run((s) => (s < 120 ? TRUST : READY), 119);
    expect(send).not.toHaveBeenCalled();
    expect(await run((s) => (s < 120 ? TRUST : READY), 125)).toHaveBeenCalledTimes(1);
  });
});

it('recreate launches the saved mode as the new launch mode', async () => {
  const c = makeCtx({ permissionMode: 'plan', launchPermissionMode: 'bypassPermissions' });
  await c.h.recreate_tmux_session(client, { sessionName: 's' }, 'r');
  expect(c.created[0].permissionMode).toBe('plan');
  expect(c.store.mock.calls[0][3]).toEqual({ permissionMode: 'plan' });
});

it('switching to a session keeps its mode, its launch mode and its live reading', async () => {
  const c = makeCtx({ permissionMode: 'plan', launchPermissionMode: 'bypassPermissions' }, true);
  await c.h.switch_tmux_session(client, { sessionName: 's' }, 'r');
  expect(c.store.mock.calls[0][3]).toEqual({
    permissionMode: 'plan',
    launchPermissionMode: 'bypassPermissions',
    sameProcess: true,
  });
});

describe('switching keeps the saved mode when tmux names the folder otherwise', () => {
  const run = async (workingDir: string, created: number | undefined) => {
    const c = makeCtx({ permissionMode: 'plan', lastUsed: 10_000 }, true);
    Object.assign(c.ctx.tmux, { listSessions: async () => [{ name: 's', workingDir, created }] });
    await c.h.switch_tmux_session(client, { sessionName: 's' }, 'r');
    return c.store.mock.calls[0][3];
  };

  it('trailing slash, symlink: the same folder', async () => {
    const link = `${dir}-link`;
    fs.symlinkSync(dir, link);
    try {
      expect(await run(`${dir}/`, 99_000)).toMatchObject({ permissionMode: 'plan' });
      expect(await run(link, 99_000)).toMatchObject({ permissionMode: 'plan' });
    } finally {
      fs.unlinkSync(link);
    }
  });

  it('another folder: kept for the same tmux session or when unsure, dropped for a new one', async () => {
    const keep = { permissionMode: 'plan', sameProcess: true };
    expect(await run(os.tmpdir(), 9_000)).toMatchObject(keep);
    expect(await run(os.tmpdir(), undefined)).toMatchObject(keep);
    expect(await run(os.tmpdir(), 99_000)).toEqual({});
  });
});

describe('set_bypass_permissions off', () => {
  const off = async (settings: unknown) => {
    const file = path.join(dir, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, JSON.stringify(settings));
    const c = makeCtx();
    const h = registerSessionHandlers(c.ctx);
    await h.set_bypass_permissions(client, { enabled: false, sessionId: 's' }, 'r');
    expect(c.sent[0].success).toBe(true);
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  };
  it('removes the bypass default', async () => {
    const s = await off({ permissions: { allow: ['Read'], defaultMode: 'bypassPermissions' } });
    expect(s).toEqual({ permissions: { allow: ['Read'] } });
  });
  it.each(['plan', 'acceptEdits'])('leaves defaultMode %s alone', async (defaultMode) => {
    expect(await off({ permissions: { defaultMode } })).toEqual({ permissions: { defaultMode } });
  });
});

describe('permission mode requests', () => {
  const setup = () => {
    const c = makeCtx();
    const svc = {
      options: jest.fn(async () => ({ canSwitch: true })),
      launchOptions: jest.fn(() => ({ canSwitch: false })),
      request: jest.fn(async () => ({ outcome: 'applied' })),
    };
    (c.ctx as unknown as Record<string, unknown>).permissionMode = svc;
    return { ...c, svc, h: registerPermissionModeHandlers(c.ctx) };
  };
  it('get: launch choices without a session, live state with one', async () => {
    const c = setup();
    await c.h.get_permission_mode(client, undefined, 'a');
    await c.h.get_permission_mode(client, { sessionId: 's' }, 'b');
    expect(c.sent).toEqual([
      { type: 'permission_mode', success: true, payload: { canSwitch: false }, requestId: 'a' },
      { type: 'permission_mode', success: true, payload: { canSwitch: true }, requestId: 'b' },
    ]);
  });
  it('set: forwards to the service; no session is an error', async () => {
    const c = setup();
    await c.h.set_session_permission_mode(client, { sessionId: 's', mode: 'plan' }, 'a');
    expect(c.svc.request).toHaveBeenCalledWith({ sessionId: 's', mode: 'plan' });
    expect(c.sent[0]).toMatchObject({ type: 'session_permission_mode_set', success: true });
    await c.h.set_session_permission_mode(client, { mode: 'plan' }, 'b');
    expect(c.sent[1].success).toBe(false);
  });
});
