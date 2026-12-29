/**
 * Starting tmux sessions so a NEW tmux server lives in its own systemd scope.
 *
 * When the daemon runs `tmux new-session` and no tmux server is running yet,
 * tmux forks the server from the daemon: it lands in companion.service's
 * cgroup, where a unit stop, an OOM kill of the unit or a KillMode change
 * would take every Claude session down with it. Instead the first session is
 * started through `systemd-run --user --scope --unit=companion-tmux-<...>`,
 * which moves the tmux client (and the server it forks) into a transient
 * scope of its own. A server that is already running is never touched (its
 * new sessions are created by the server itself, wherever it lives).
 *
 * Falls back to plain `tmux` where systemd-run is not usable: not Linux, inside
 * a container (`containerInfo()`), no `systemd-run` binary, no user manager
 * (XDG_RUNTIME_DIR missing), COMPANION_TMUX_SCOPE=0, or when systemd-run itself
 * fails (the session is then created directly).
 *
 * A tmux server hands the environment it was started with to every session, so
 * all three ways of starting one run without the daemon's own secrets
 * (daemon-secrets.ts), and a server that already carries them is cleaned
 * (`scrubTmuxGlobalEnv`, at daemon startup and before each new session).
 *
 * All subprocesses go through execFile (no shell) with SIGKILL timeouts.
 */
import * as fs from 'fs';
import * as path from 'path';
import { SESSION_COLUMNS, SESSION_ROWS } from './constants';
import { trySub } from './impact/sub';
import { containerInfo } from './container';
import {
  DAEMON_SECRET_NAMES,
  USER_SETTABLE_SECRET_NAMES,
  withoutDaemonSecrets,
} from './daemon-secrets';
import { isSandbox } from './sandbox';

const TMUX_TIMEOUT_MS = 5000;
/** Cleaning is best effort: it may delay a new session by at most two of these. */
const SCRUB_TIMEOUT_MS = 2000;

export interface TmuxServerEnv {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  inContainer: boolean;
  /** Is this binary on PATH? */
  which: (bin: string) => boolean;
}

function whichOnPath(bin: string, env: NodeJS.ProcessEnv = process.env): boolean {
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try {
      fs.accessSync(path.join(dir, bin), fs.constants.X_OK);
      return true;
    } catch {
      // keep looking
    }
  }
  return false;
}

export function defaultTmuxServerEnv(): TmuxServerEnv {
  return {
    platform: process.platform,
    env: process.env,
    inContainer: containerInfo() !== null,
    which: (b) => whichOnPath(b),
  };
}

/** Whether a new tmux server should be started inside its own systemd scope. */
export function scopeUsable(e: TmuxServerEnv): boolean {
  const flag = (e.env.COMPANION_TMUX_SCOPE || '').trim().toLowerCase();
  if (flag === '0' || flag === 'false' || flag === 'off' || flag === 'no') return false;
  if (e.platform !== 'linux' || e.inContainer) return false;
  if (!e.env.XDG_RUNTIME_DIR) return false;
  return e.which('systemd-run');
}

/** A unique, valid transient unit name for this server's scope. */
export function scopeUnitName(now = Date.now(), env: NodeJS.ProcessEnv = process.env): string {
  const sock = (env.TMUX_TMPDIR ? 'private-' : '') + (process.getuid?.() ?? 'u');
  const safe = sock.replace(/[^A-Za-z0-9_-]/g, '_');
  return `companion-tmux-${safe}-${now.toString(36)}`;
}

/** The command line that starts `tmux <args>` (scoped only when no server runs). */
export function newSessionCommand(
  tmuxArgs: string[],
  serverRunning: boolean,
  e: TmuxServerEnv,
  now = Date.now()
): { cmd: string; args: string[]; scoped: boolean } {
  if (serverRunning || !scopeUsable(e)) return { cmd: 'tmux', args: tmuxArgs, scoped: false };
  return {
    cmd: 'systemd-run',
    args: [
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      `--unit=${scopeUnitName(now, e.env)}`,
      '--description=tmux server started by Companion',
      'tmux',
      ...tmuxArgs,
    ],
    scoped: true,
  };
}

/** True when a tmux server answers (an empty server exits by itself, so this is sessions > 0). */
export async function tmuxServerRunning(): Promise<boolean> {
  const r = await trySub(
    'tmux:list-sessions@server',
    'tmux',
    ['list-sessions', '-F', '#{session_name}'],
    {
      timeoutMs: TMUX_TIMEOUT_MS,
    }
  );
  return !r.error;
}

/**
 * Which daemon secrets to remove, given `tmux show-environment -g` output
 * (pure). A key the user set in tmux on purpose (a value other than the
 * daemon's) stays; the app then shows that it overrides the login.
 */
export function leakedSecretNames(globalEnv: string, daemonEnv: NodeJS.ProcessEnv): string[] {
  const lines = globalEnv.split('\n');
  return DAEMON_SECRET_NAMES.filter((name) => {
    const line = lines.find((l) => l.startsWith(`${name}=`));
    if (line === undefined) return false;
    if (!USER_SETTABLE_SECRET_NAMES.has(name)) return true;
    const own = daemonEnv[name];
    return !!own && line.slice(name.length + 1) === own;
  });
}

/**
 * A sandbox daemon may share the user's default tmux server with production:
 * it only ever cleans a private one (own TMUX_TMPDIR, no inherited $TMUX).
 */
export function mayScrubTmuxServer(env: NodeJS.ProcessEnv): boolean {
  return !isSandbox(env) || (!!env.TMUX_TMPDIR && !env.TMUX);
}

/**
 * Remove the daemon's secrets from the running tmux server's global
 * environment, so sessions created from now on do not inherit them (sessions
 * already running keep what they have). Never throws and never logs a value;
 * returns the names removed. No server running = nothing to do.
 */
export async function scrubTmuxGlobalEnv(
  env: NodeJS.ProcessEnv = process.env,
  log: (line: string) => void = (l) => console.log(l)
): Promise<string[]> {
  try {
    if (!mayScrubTmuxServer(env)) return [];
    const opts = { timeoutMs: SCRUB_TIMEOUT_MS, env: withoutDaemonSecrets(env) };
    const shown = await trySub(
      'tmux:show-environment@server',
      'tmux',
      ['show-environment', '-g'],
      opts
    );
    if (shown.error) {
      if (shown.timedOut) log('TmuxServer: could not check the tmux environment (timed out)');
      return [];
    }
    const names = leakedSecretNames(shown.stdout, env);
    if (names.length === 0) return [];
    const args = names.flatMap((n, i) => [...(i ? [';'] : []), 'set-environment', '-g', '-u', n]);
    const r = await trySub('tmux:set-environment@server', 'tmux', args, opts);
    if (r.error) {
      log(`TmuxServer: could not remove ${names.join(', ')} from the tmux environment`);
      return [];
    }
    log(`TmuxServer: removed ${names.join(', ')} from the running tmux server's environment`);
    return names;
  } catch {
    log('TmuxServer: could not clean the tmux environment');
    return [];
  }
}

export interface StartSessionDeps {
  serverRunning?: () => Promise<boolean>;
  /** Runs a command that may start a tmux server, with exactly `env`. */
  run?: (
    cmd: string,
    args: string[],
    env: NodeJS.ProcessEnv
  ) => Promise<{ ok: boolean; stderr: string }>;
  /** Clean a server that is already running (default: the real one, unless `run` is faked). */
  scrub?: (env: NodeJS.ProcessEnv) => Promise<unknown>;
  sessionExists?: (name: string) => Promise<boolean>;
  env?: TmuxServerEnv;
  log?: (line: string) => void;
}

async function defaultRun(
  cmd: string,
  args: string[],
  env: NodeJS.ProcessEnv
): Promise<{ ok: boolean; stderr: string }> {
  const kind = cmd === 'tmux' ? 'tmux:new-session' : 'systemd-run:tmux';
  const r = await trySub(kind, cmd, args, { timeoutMs: TMUX_TIMEOUT_MS * 2, env });
  return { ok: !r.error, stderr: r.stderr || (r.error ? String(r.error.message || r.error) : '') };
}

async function defaultSessionExists(name: string): Promise<boolean> {
  const r = await trySub('tmux:has-session@server', 'tmux', ['has-session', '-t', name], {
    timeoutMs: TMUX_TIMEOUT_MS,
  });
  return !r.error;
}

/**
 * `tmux new-session <args>` for session `name`, SESSION_COLUMNS x SESSION_ROWS; throws (like execFile) when the
 * session could not be created.
 */
export async function startTmuxSession(
  name: string,
  newSessionArgs: string[],
  deps: StartSessionDeps = {}
): Promise<{ scoped: boolean }> {
  const env = deps.env || defaultTmuxServerEnv();
  const run = deps.run || defaultRun;
  const log = deps.log || ((l: string) => console.log(l));
  // Before the caller's arguments: a shell command may come last.
  const size = ['-x', String(SESSION_COLUMNS), '-y', String(SESSION_ROWS)];
  const tmuxArgs = ['new-session', ...size, ...newSessionArgs];
  const running = scopeUsable(env) ? await (deps.serverRunning || tmuxServerRunning)() : true; // no scope possible: may or may not run
  if (running) {
    const scrub = deps.scrub || (deps.run ? null : (e: NodeJS.ProcessEnv) => scrubTmuxGlobalEnv(e));
    try {
      await scrub?.(env.env);
    } catch {
      // best effort: never blocks the session
    }
  }
  const c = newSessionCommand(tmuxArgs, running, env);
  const childEnv = withoutDaemonSecrets(env.env);
  const first = await run(c.cmd, c.args, childEnv);
  if (first.ok) {
    if (c.scoped)
      log(`TmuxServer: started a new tmux server in its own systemd scope (${c.args[4].slice(7)})`);
    return { scoped: c.scoped };
  }
  if (c.scoped) {
    // systemd-run itself may have failed (no user bus): unless tmux did create
    // the session, fall back to plain tmux.
    if (await (deps.sessionExists || defaultSessionExists)(name)) return { scoped: true };
    log(
      `TmuxServer: systemd-run failed (${first.stderr.trim().slice(0, 200)}); starting tmux directly`
    );
    const second = await run('tmux', tmuxArgs, childEnv);
    if (second.ok) return { scoped: false };
    throw new Error(second.stderr.trim() || 'tmux new-session failed');
  }
  throw new Error(first.stderr.trim() || 'tmux new-session failed');
}
