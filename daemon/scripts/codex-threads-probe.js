#!/usr/bin/env node
/**
 * codex-threads-probe: live end-to-end test of the Codex-app thread tools
 * (mcp/dist/codex-app.js -> threads_* on the daemon) on the throwaway PROBE
 * instance only, the way a Codex chat calls them:
 *
 *   a parent "chat" = a tmux session on the probe's PRIVATE tmux server whose
 *   pane runs this script in --driver mode; the driver starts the MCP server as
 *   its child, so the daemon finds the caller by pid ancestry (no TMUX_PANE).
 *
 *   list_projects   caller resolved to the parent session, its folder is a project
 *   create_thread   a real Codex (permissionMode default) in a plain non-git folder
 *                   (no trust prompt), startup prompt sent, thread id returned
 *   create_thread   the same request again -> "existing", nothing spawned
 *   set_thread_title  persisted, shown by list_threads
 *   list_threads    the child is nested under the parent (parentSessionName)
 *
 * Run (see docs/codex.md for the private tmux dir):
 *   T=/tmp/claude-1000/cdxt; W=/tmp/claude-1000/cdxt-work; mkdir -p -m 700 $T; mkdir -p $W
 *   (W under /tmp: the probe HOME is the sandbox home, so only /tmp passes the cwd check)
 *   env -u TMUX -u TMUX_PANE TMUX_TMPDIR=$T HERALD_SANDBOX_DISPATCH=1 bin/herald-sandbox --instance probe start
 *   env -u TMUX -u TMUX_PANE node daemon/scripts/codex-threads-probe.js --tmux-tmpdir $T --work $W
 *   bin/herald-sandbox --instance probe stop; rm -rf $T $W
 *
 * Costs one tiny Codex turn of the user's OpenAI quota.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const MCP = path.join(ROOT, 'mcp', 'dist', 'codex-app.js');
const PROBE_CONFIG =
  process.env.PROBE_CONFIG || path.join(os.homedir(), '.cache', 'companion-herald-sandbox-probe', 'config.json');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : def;
}

// ---------------------------------------------------------------- driver mode
async function driver() {
  const out = arg('--out');
  const work = arg('--work');
  const results = { steps: [] };
  const child = spawn(process.execPath, [MCP], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, COMPANION_CONFIG: PROBE_CONFIG },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const waiters = new Map();
  child.stdout.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      try {
        const msg = JSON.parse(line);
        if (msg.id && waiters.has(msg.id)) waiters.get(msg.id)(msg);
      } catch {}
    }
  });
  child.stderr.on('data', (d) => (results.stderr = (results.stderr || '') + d));
  let id = 0;
  const rpc = (method, params) =>
    new Promise((resolve) => {
      const n = ++id;
      waiters.set(n, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
  const call = async (name, args) => {
    const r = await rpc('tools/call', { name, arguments: args });
    const res = r.result || {};
    let body = null;
    try {
      body = JSON.parse(res.content[0].text);
    } catch {
      body = res.content ? res.content[0].text : r.error;
    }
    results.steps.push({ name, args, isError: !!res.isError, body });
    return body;
  };
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '1' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const tools = await rpc('tools/list', {});
    results.tools = tools.result.tools.map((t) => t.name);
    await call('list_projects', {});
    await call('list_threads', {});
    const req = {
      startupPrompt: 'Reply with the single word OK and nothing else.',
      commandRoot: path.join(work, 'child'),
      title: 'Probe child',
      settings: { permissionMode: 'default', model: 'ignored-model' },
    };
    const created = await call('create_thread', req);
    await call('create_thread', req);
    const tid = created && (created.threadId || created.id);
    if (tid) await call('set_thread_title', { thread_id: tid, name: 'Probe child renamed' });
    await call('list_threads', {});
  } catch (e) {
    results.error = String(e && e.stack ? e.stack : e);
  }
  child.kill();
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
}

// ----------------------------------------------------------------- outer mode
function outer() {
  const T = arg('--tmux-tmpdir');
  const W = arg('--work');
  if (!T || !W) {
    console.error('usage: codex-threads-probe.js --tmux-tmpdir <dir> --work <dir>');
    process.exit(2);
  }
  const env = { ...process.env, TMUX_TMPDIR: T };
  delete env.TMUX;
  delete env.TMUX_PANE;
  const tmux = (args) => execFileSync('tmux', args, { env, encoding: 'utf-8' });
  fs.mkdirSync(path.join(W, 'parent'), { recursive: true });
  fs.mkdirSync(path.join(W, 'child'), { recursive: true });
  const out = path.join(W, 'driver-out.json');
  fs.rmSync(out, { force: true });
  const PARENT = 'thrprobe-parent';
  const cmd = `${process.execPath} ${__filename} --driver --out ${out} --work ${W}; sleep 600`;
  tmux(['new-session', '-d', '-s', PARENT, '-x', '160', '-y', '45', '-c', path.join(W, 'parent'), '-e', 'COMPANION_APP=1', cmd]);
  const started = Date.now();
  const tick = () => {
    if (!fs.existsSync(out)) {
      if (Date.now() - started > 180_000) return finish(null);
      return setTimeout(tick, 1000);
    }
    finish(JSON.parse(fs.readFileSync(out, 'utf-8')));
  };
  const checks = [];
  const record = (name, ok, detail) => {
    checks.push({ name, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  -- ${detail}` : ''}`);
  };
  function finish(r) {
    let children = [];
    try {
      children = tmux(['list-sessions', '-F', '#{session_name}']).split('\n').filter((s) => s && s !== PARENT);
    } catch {}
    if (!r) {
      record('driver finished', false, 'timeout');
    } else {
      if (r.error) console.log('driver error:', r.error);
      const step = (i) => r.steps[i] || { body: {} };
      record('five tools listed', JSON.stringify((r.tools || []).sort()) === JSON.stringify(['create_thread', 'list_projects', 'list_threads', 'send_message_to_thread', 'set_thread_title']), (r.tools || []).join(','));
      const lp = step(0).body;
      record('list_projects: caller resolved by pid to the parent', lp.caller && lp.caller.sessionName === PARENT, JSON.stringify(lp.caller));
      record('list_projects: caller project is current', !!lp.currentProjectId && (lp.projects || []).some((p) => p.id === lp.currentProjectId && p.isCurrent), lp.currentProjectId);
      const c1 = step(2);
      record('create_thread: created with a thread id', !c1.isError && c1.body.result === 'created' && !!c1.body.threadId && !String(c1.body.threadId).startsWith('tmux:'), JSON.stringify({ result: c1.body.result, threadId: c1.body.threadId, note: c1.body.note, error: c1.body.error, detail: c1.body.detail }));
      record('create_thread: model reported as ignored', Array.isArray(c1.body.ignoredSettings) && c1.body.ignoredSettings.includes('model'), JSON.stringify(c1.body.ignoredSettings));
      const c2 = step(3);
      record('create_thread again: existing, same session', c2.body.result === 'existing' && c2.body.sessionName === c1.body.sessionName, `${c2.body.result} ${c2.body.sessionName}`);
      const st = step(4);
      record('set_thread_title: ok', !st.isError && st.body.title === 'Probe child renamed', st.body.title || st.body.error);
      const lt = step(5).body;
      const kid = (lt.threads || []).find((t) => t.sessionName === c1.body.sessionName);
      record('list_threads: child nested under parent with title', !!kid && kid.parentSessionName === PARENT && kid.title === 'Probe child renamed' && !kid.archived, JSON.stringify(kid && { parent: kid.parentSessionName, title: kid.title, archived: kid.archived, cwd: kid.cwd }));
      record('one child session spawned (no double spawn)', children.length === 1, children.join(','));
    }
    for (const s of [PARENT, ...children]) {
      try {
        tmux(['kill-session', '-t', s]);
      } catch {}
    }
    const failed = checks.filter((c) => !c.ok).length;
    console.log(`\n${checks.length - failed}/${checks.length} passed`);
    process.exit(failed ? 1 : 0);
  }
  tick();
}

if (process.argv.includes('--driver')) driver();
else outer();
