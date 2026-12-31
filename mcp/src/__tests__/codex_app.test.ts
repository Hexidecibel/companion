import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callCodexAppTool, callerThreadId, normalizeCreate, CODEX_APP_TOOLS, type DaemonRequest } from '../codex-app/tools';
import { pickListener, resolveLocalDaemon } from '../codex-app/local-config';

const caller = { pid: 42, cwd: '/w' };

function fake(reply: (type: string, payload: any) => any) {
  const calls: Array<{ type: string; payload: any; timeoutMs: number }> = [];
  const request: DaemonRequest = async (type, payload, timeoutMs) => {
    calls.push({ type, payload, timeoutMs });
    return reply(type, payload);
  };
  return { request, calls };
}

const thread = {
  id: 'rollout-1',
  threadId: 'rollout-1',
  sessionName: 'guyde-a',
  title: 'A',
  titleSet: true,
  cwd: '/w/a',
  projectId: 'proj_x',
  projectName: 'w',
  parentThreadId: 'rollout-0',
  parentSessionName: 'guyde',
  archived: false,
  pending: false,
  status: 'ready',
  agent: 'codex',
  isCaller: false,
};

test('exposes the Codex-app tool names', () => {
  assert.deepEqual(
    CODEX_APP_TOOLS.map((t) => t.name).sort(),
    ['create_thread', 'list_projects', 'list_threads', 'send_message_to_thread', 'set_thread_title']
  );
});

test('normalizeCreate accepts aliases and nested settings', () => {
  const n = normalizeCreate(
    { startupPrompt: 'go', cwd: '/w/a', project_id: 'proj_x', name: 'A', settings: { model: 'gpt-5', permissionMode: 'bypassPermissions', reasoning: 'high' }, extra: 1 },
    caller
  );
  assert.equal(n.error, undefined);
  assert.deepEqual(n.payload, {
    caller,
    prompt: 'go',
    commandRoot: '/w/a',
    project: 'proj_x',
    title: 'A',
    permissionMode: 'bypassPermissions',
    model: 'gpt-5',
  });
  assert.deepEqual(n.ignored.sort(), ['extra', 'settings.reasoning']);
});

test('normalizeCreate rejects a missing prompt and non-local creation', () => {
  assert.match(normalizeCreate({ commandRoot: '/w' }, caller).error ?? '', /prompt/);
  assert.match(normalizeCreate({ prompt: 'x', location: 'cloud' }, caller).error ?? '', /local/);
  assert.equal(normalizeCreate({ prompt: 'x', location: 'local' }, caller).error, undefined);
});

test('create_thread maps to threads_create with a long timeout and surfaces the result', async () => {
  const f = fake(() => ({ success: true, payload: { result: 'created', thread, ignoredSettings: ['model'] } }));
  const res = await callCodexAppTool('create_thread', { prompt: 'go', commandRoot: '/w/a' }, { request: f.request, caller });
  assert.equal(f.calls[0].type, 'threads_create');
  assert.ok(f.calls[0].timeoutMs >= 60_000);
  assert.equal(res.isError, undefined);
  const body = JSON.parse(res.content[0].text);
  assert.equal(body.result, 'created');
  assert.equal(body.threadId, 'rollout-1');
  assert.equal(body.workingFolder, '/w/a');
  assert.deepEqual(body.ignoredSettings, ['model']);
});

test('daemon errors become isError results with a capability hint', async () => {
  const f = fake(() => ({ success: false, error: 'capability_disabled', payload: { detail: 'dispatch off' } }));
  const res = await callCodexAppTool('create_thread', { prompt: 'go' }, { request: f.request, caller });
  assert.equal(res.isError, true);
  const body = JSON.parse(res.content[0].text);
  assert.equal(body.error, 'capability_disabled');
  assert.match(body.hint, /dispatch/);
});

test('list_threads passes filters and the caller hint', async () => {
  const f = fake(() => ({ success: true, payload: { caller: { sessionName: 'guyde' }, threads: [thread], pendingCreations: [] } }));
  const res = await callCodexAppTool('list_threads', { projectId: 'proj_x', include_archived: false }, { request: f.request, caller });
  assert.deepEqual(f.calls[0].payload, { caller, project: 'proj_x', includeArchived: false });
  const body = JSON.parse(res.content[0].text);
  assert.equal(body.threads[0].parentThreadId, 'rollout-0');
});

test('list_projects reports currentProjectId', async () => {
  const f = fake(() => ({ success: true, payload: { caller: { projectId: 'proj_x' }, projects: [{ id: 'proj_x' }] } }));
  const body = JSON.parse((await callCodexAppTool('list_projects', {}, { request: f.request, caller })).content[0].text);
  assert.equal(body.currentProjectId, 'proj_x');
});

test('set_thread_title accepts thread_id / name and validates', async () => {
  const f = fake(() => ({ success: true, payload: { thread } }));
  await callCodexAppTool('set_thread_title', { thread_id: 'rollout-1', name: 'B' }, { request: f.request, caller });
  assert.deepEqual(f.calls[0].payload, { caller, threadId: 'rollout-1', title: 'B' });
  const bad = await callCodexAppTool('set_thread_title', { title: 'B' }, { request: f.request, caller });
  assert.equal(bad.isError, true);
});

test('pickListener prefers the dispatch-enabled listener', () => {
  const l = pickListener({
    listeners: [
      { port: 9878, token: 'b' },
      { port: 9877, token: 'a', remote_capabilities: { enabled: true, dispatch: { enabled: true } } },
    ],
  });
  assert.deepEqual(l, { port: 9877, token: 'a', tls: false });
  assert.deepEqual(pickListener({ port: 9000, token: 'z' }), { port: 9000, token: 'z', tls: false });
});

test('resolveLocalDaemon reads the config and honours env overrides', () => {
  const read = () => JSON.stringify({ listeners: [{ port: 9877, token: 'a' }] });
  const d = resolveLocalDaemon({ COMPANION_CONFIG: '/x.json' }, read);
  assert.equal(d.host, '127.0.0.1');
  assert.equal(d.port, 9877);
  assert.equal(d.token, 'a');
  const o = resolveLocalDaemon({ COMPANION_CONFIG: '/x.json', COMPANION_DAEMON_PORT: '9888', COMPANION_DAEMON_TOKEN: 't' }, read);
  assert.equal(o.port, 9888);
  assert.equal(o.token, 't');
  assert.throws(() => resolveLocalDaemon({ COMPANION_CONFIG: '/x.json' }, () => '{}'), /token/);
});

test('message requires a single available thread and pins delivery to its rollout', async () => {
  const ready = { ...thread, status: 'waiting' };
  for (const threads of [[], [ready, ready], [{ ...ready, isCaller: true }], [{ ...ready, status: 'working' }], [ready]]) {
    const f = fake(() => ({ success: true, payload: { threads } }));
    const result = await callCodexAppTool('send_message_to_thread',
      { threadId: ready.id, message: 'hello' }, { request: f.request, caller });
    if (threads.length === 1 && threads[0] === ready) {
      assert.deepEqual(f.calls[1].payload, { tmuxSessionName: ready.sessionName, expectedThreadId: ready.id, input: 'hello' });
    } else {
      assert.equal(result.isError, true);
      assert.equal(f.calls.length, 1);
    }
  }
});

test('the caller thread comes from the call itself, then from the environment', () => {
  const env = { CODEX_THREAD_ID: 'from-env' };
  assert.equal(callerThreadId({ threadId: 'from-call' }, env), 'from-call');
  assert.equal(callerThreadId({ threadId: '' }, env), 'from-env');
  assert.equal(callerThreadId({ threadId: 7 }, env), 'from-env');
  assert.equal(callerThreadId(undefined, {}), undefined);
});
