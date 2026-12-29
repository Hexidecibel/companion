/**
 * tmux in its own systemd scope (tmux-server.ts) and app spawns launching
 * `claude --permission-mode bypassPermissions` without touching the project's
 * .claude/settings.json (session-spawn.ts).
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  leakedSecretNames,
  mayScrubTmuxServer,
  newSessionCommand,
  scrubTmuxGlobalEnv,
  scopeUsable,
  scopeUnitName,
  startTmuxSession,
  type TmuxServerEnv,
} from '../tmux-server';
import { claudeCommand } from '../tmux-manager';
import { DAEMON_SECRET_NAMES, withoutDaemonSecrets } from '../daemon-secrets';
import { LOADABLE } from '../setup/secrets';
import * as sub from '../impact/sub';
import { createClaudeSession, SPAWN_PERMISSION_MODE } from '../session-spawn';

const linux = (over: Partial<TmuxServerEnv> = {}): TmuxServerEnv => ({
  platform: 'linux',
  env: { XDG_RUNTIME_DIR: '/run/user/1000', PATH: '/usr/bin' },
  inContainer: false,
  which: (b) => b === 'systemd-run',
  ...over,
});

describe('scopeUsable', () => {
  it('needs Linux, no container, a user manager and systemd-run', () => {
    expect(scopeUsable(linux())).toBe(true);
    expect(scopeUsable(linux({ platform: 'darwin' }))).toBe(false);
    expect(scopeUsable(linux({ inContainer: true }))).toBe(false);
    expect(scopeUsable(linux({ env: { PATH: '/usr/bin' } }))).toBe(false);
    expect(scopeUsable(linux({ which: () => false }))).toBe(false);
    expect(
      scopeUsable(linux({ env: { XDG_RUNTIME_DIR: '/run/user/1000', COMPANION_TMUX_SCOPE: '0' } }))
    ).toBe(false);
  });
});

describe('newSessionCommand', () => {
  const args = ['new-session', '-d', '-s', 'x', '-c', '/tmp'];
  it('wraps the first session of a new server in a systemd scope', () => {
    const c = newSessionCommand(args, false, linux(), 1_800_000_000_000);
    expect(c.scoped).toBe(true);
    expect(c.cmd).toBe('systemd-run');
    expect(c.args.slice(0, 4)).toEqual(['--user', '--scope', '--quiet', '--collect']);
    expect(c.args[4]).toMatch(/^--unit=companion-tmux-[A-Za-z0-9_-]+$/);
    expect(c.args.slice(c.args.indexOf('tmux'))).toEqual(['tmux', ...args]);
  });
  it('leaves a running server alone and falls back to plain tmux without systemd', () => {
    expect(newSessionCommand(args, true, linux())).toEqual({ cmd: 'tmux', args, scoped: false });
    expect(newSessionCommand(args, false, linux({ inContainer: true }))).toEqual({
      cmd: 'tmux',
      args,
      scoped: false,
    });
  });
  it('unit names are unique per start and valid', () => {
    expect(scopeUnitName(1, {})).not.toBe(scopeUnitName(2, {}));
    expect(scopeUnitName(1, { TMUX_TMPDIR: '/tmp/x' })).toMatch(/^companion-tmux-private-/);
  });
});

describe('startTmuxSession', () => {
  it('starts scoped when no server runs; never probes or scopes when it cannot', async () => {
    const run = jest.fn(async () => ({ ok: true, stderr: '' }));
    const serverRunning = jest.fn(async () => false);
    const r = await startTmuxSession('x', ['-d', '-s', 'x'], {
      env: linux(),
      run,
      serverRunning,
      log: () => {},
    });
    expect(r.scoped).toBe(true);
    expect((run.mock.calls[0] as unknown as string[])[0]).toBe('systemd-run');

    run.mockClear();
    serverRunning.mockClear();
    await startTmuxSession('x', ['-d', '-s', 'x'], {
      env: linux({ platform: 'darwin' }),
      run,
      serverRunning,
    });
    expect(serverRunning).not.toHaveBeenCalled();
    expect((run.mock.calls[0] as unknown[]).slice(0, 2)).toEqual([
      'tmux',
      ['new-session', '-x', '80', '-y', '60', '-d', '-s', 'x'],
    ]);
  });

  it('falls back to plain tmux when systemd-run fails and no session was made', async () => {
    const run = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, stderr: 'Failed to connect to bus' })
      .mockResolvedValueOnce({ ok: true, stderr: '' });
    const r = await startTmuxSession('x', ['-d', '-s', 'x'], {
      env: linux(),
      run,
      serverRunning: async () => false,
      sessionExists: async () => false,
      log: () => {},
    });
    expect(r.scoped).toBe(false);
    expect(run.mock.calls[1].slice(0, 2)).toEqual([
      'tmux',
      ['new-session', '-x', '80', '-y', '60', '-d', '-s', 'x'],
    ]);
  });

  it('throws when tmux itself fails (duplicate session)', async () => {
    await expect(
      startTmuxSession('x', ['-d', '-s', 'x'], {
        env: linux(),
        run: async () => ({ ok: false, stderr: 'duplicate session: x' }),
        serverRunning: async () => true,
      })
    ).rejects.toThrow('duplicate session');
  });
});

describe('daemon secrets never reach a tmux server', () => {
  const FAKE = Object.fromEntries(DAEMON_SECRET_NAMES.map((n) => [n, `fake-${n}`]));
  const base = { XDG_RUNTIME_DIR: '/run/user/1000', PATH: '/usr/bin', KEEP: 'yes' };
  const envWith = () => linux({ env: { ...base, ...FAKE } });
  const saved = { ...process.env };
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...saved };
  });

  it('one list: the secrets loader, the Docker start script and the manifest agree', () => {
    expect([...LOADABLE]).toEqual([...DAEMON_SECRET_NAMES]);
    const root = path.join(__dirname, '../../..');
    const sh = fs.readFileSync(path.join(root, 'docker/start-daemon.sh'), 'utf-8');
    const unset = [...sh.matchAll(/ -u ([A-Z0-9_]+)/g)].map((m) => m[1]);
    expect(unset.sort()).toEqual([...DAEMON_SECRET_NAMES].sort());
    const manifest = fs.readFileSync(path.join(root, '.cush-secrets'), 'utf-8');
    const refs = manifest.slice(manifest.indexOf('[secrets]'));
    for (const m of refs.matchAll(/^([A-Z][A-Z0-9_]*)\s*=/gm)) {
      expect(DAEMON_SECRET_NAMES).toContain(m[1]);
    }
  });

  it('withoutDaemonSecrets copies', () => {
    const env = { ...base, ...FAKE };
    expect(withoutDaemonSecrets(env)).toEqual(base);
    expect(env).toEqual({ ...base, ...FAKE });
  });

  it('strips them on the scoped, plain and fallback paths; the source env is unchanged', async () => {
    const ok = { ok: true, stderr: '' };
    const e = envWith();
    const run = jest.fn(async (_cmd: string, _args: string[], _env: NodeJS.ProcessEnv) => ok);
    const args = ['-d', '-s', 'x'];
    const deps = { run, sessionExists: async () => false, log: () => {} };
    await startTmuxSession('x', args, { ...deps, env: e, serverRunning: async () => false });
    await startTmuxSession('x', args, { ...deps, env: e, serverRunning: async () => true });
    run.mockResolvedValueOnce({ ok: false, stderr: 'no bus' });
    await startTmuxSession('x', args, { ...deps, env: e, serverRunning: async () => false });
    expect(run.mock.calls.map((c) => c[0])).toEqual(['systemd-run', 'tmux', 'systemd-run', 'tmux']);
    for (const c of run.mock.calls) expect(c[2]).toEqual(base);
    expect(e.env).toEqual({ ...base, ...FAKE });
  });

  it('the real runner passes the stripped env and leaves process.env alone', async () => {
    Object.assign(process.env, FAKE);
    const trySub = jest
      .spyOn(sub, 'trySub')
      .mockResolvedValue({ stdout: '', stderr: '', code: 0, timedOut: false, error: null });
    await startTmuxSession('x', ['-d', '-s', 'x'], {
      env: linux({ env: process.env }),
      serverRunning: async () => false,
      log: () => {},
    });
    const env = trySub.mock.calls[0][3]?.env;
    expect(env?.PATH).toBe(process.env.PATH);
    for (const n of DAEMON_SECRET_NAMES) {
      expect(env).not.toHaveProperty(n);
      expect(process.env[n]).toBe(FAKE[n]);
    }
  });

  it('cleans a running server first, and a failing cleanup does not block the session', async () => {
    const order: string[] = [];
    const run = async () => {
      order.push('run');
      return { ok: true, stderr: '' };
    };
    const scrub = async () => {
      order.push('scrub');
      throw new Error('boom');
    };
    const deps = { env: envWith(), run, scrub, log: () => {} };
    await startTmuxSession('x', [], { ...deps, serverRunning: async () => true });
    expect(order).toEqual(['scrub', 'run']);
    order.length = 0;
    await startTmuxSession('x', [], { ...deps, serverRunning: async () => false });
    expect(order).toEqual(['run']);
  });

  it('removes APNS_* / HERALD_* always, ANTHROPIC_API_KEY only when it is the daemon key', () => {
    const shown =
      'A=1\n-APNS_TOPIC\nAPNS_KEY_P8=other\nHERALD_LLM_API_KEY=x\nANTHROPIC_API_KEY=k1\n';
    const always = ['HERALD_LLM_API_KEY', 'APNS_KEY_P8'];
    expect(leakedSecretNames(shown, { ANTHROPIC_API_KEY: 'k1' })).toEqual([
      'ANTHROPIC_API_KEY',
      ...always,
    ]);
    expect(leakedSecretNames(shown, { ANTHROPIC_API_KEY: 'k2' })).toEqual(always);
    expect(leakedSecretNames(shown, {})).toEqual(always);
    expect(leakedSecretNames('ANTHROPIC_API_KEY=\n', { ANTHROPIC_API_KEY: '' })).toEqual([]);
    expect(leakedSecretNames('A=1\n', FAKE)).toEqual([]);
  });

  it('scrubTmuxGlobalEnv: names only in argv and logs, failures tolerated', async () => {
    const res = (over: object = {}) => ({
      stdout: '',
      stderr: '',
      code: 0,
      timedOut: false,
      error: null,
      ...over,
    });
    const shown = Object.entries(FAKE)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const logs: string[] = [];
    const log = (l: string) => void logs.push(l);
    const trySub = jest.spyOn(sub, 'trySub');

    trySub.mockResolvedValueOnce(res({ stdout: shown })).mockResolvedValueOnce(res());
    expect(await scrubTmuxGlobalEnv({ ...base, ...FAKE }, log)).toEqual([...DAEMON_SECRET_NAMES]);
    expect(trySub.mock.calls[1][2].slice(0, 5)).toEqual([
      'set-environment',
      '-g',
      '-u',
      'ANTHROPIC_API_KEY',
      ';',
    ]);
    const err = new Error(`failed near ${FAKE.ANTHROPIC_API_KEY}`);
    trySub
      .mockResolvedValueOnce(res({ stdout: shown }))
      .mockResolvedValueOnce(res({ error: err, stderr: FAKE.APNS_KEY_P8 }));
    expect(await scrubTmuxGlobalEnv({ ...base, ...FAKE }, log)).toEqual([]);
    trySub.mockResolvedValueOnce(res({ error: err }));
    expect(await scrubTmuxGlobalEnv({ ...base, ...FAKE }, log)).toEqual([]);
    trySub.mockRejectedValueOnce(err);
    expect(await scrubTmuxGlobalEnv({ ...base, ...FAKE }, log)).toEqual([]);

    const seen = JSON.stringify([logs, trySub.mock.calls.map((c) => c[2])]);
    expect(logs).toHaveLength(3);
    expect(seen).not.toContain('fake-');
  });

  it('a sandbox daemon only cleans a private tmux server', async () => {
    const sb = { ...base, COMPANION_SANDBOX: '1' };
    expect(mayScrubTmuxServer(base)).toBe(true);
    expect(mayScrubTmuxServer(sb)).toBe(false);
    expect(mayScrubTmuxServer({ ...sb, TMUX_TMPDIR: '/tmp/p' })).toBe(true);
    expect(mayScrubTmuxServer({ ...sb, TMUX_TMPDIR: '/tmp/p', TMUX: '/tmp/d,1,0' })).toBe(false);
    const trySub = jest.spyOn(sub, 'trySub');
    expect(await scrubTmuxGlobalEnv({ ...sb, ...FAKE }, () => {})).toEqual([]);
    expect(trySub).not.toHaveBeenCalled();
  });
});

describe('app spawns: permission mode flag, no settings.json writes', () => {
  it('claudeCommand', () => {
    expect(claudeCommand()).toBe('claude');
    expect(claudeCommand('bypassPermissions')).toBe('claude --permission-mode bypassPermissions');
  });

  it('createClaudeSession launches with the flag, stores it, and writes nothing into the project', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spawn-flag-'));
    const existing = path.join(dir, '.claude');
    try {
      const createSession = jest.fn(async () => ({ success: true }));
      const store = jest.fn();
      const names = new Map<string, string>();
      const r = await createClaudeSession(
        {
          tmux: { createSession, generateSessionName: () => 'proj' } as never,
          storeTmuxSessionConfig: store,
          sessionNameStore: { get: (n) => names.get(n), set: (n, f) => void names.set(n, f) },
          watcher: { markSessionAsNew: () => {}, refreshTmuxPaths: async () => {} },
          log: () => {},
        },
        { workingDir: dir }
      );
      expect(r.success).toBe(true);
      expect(createSession).toHaveBeenCalledWith('proj', dir, true, {
        permissionMode: SPAWN_PERMISSION_MODE,
      });
      expect(store).toHaveBeenCalledWith('proj', dir, true, {
        permissionMode: 'bypassPermissions',
      });
      expect(fs.existsSync(existing)).toBe(false);

      // A settings file an older version wrote is left exactly as it was.
      fs.mkdirSync(existing);
      const old = JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } });
      fs.writeFileSync(path.join(existing, 'settings.json'), old);
      await createClaudeSession(
        {
          tmux: { createSession, generateSessionName: () => 'proj2' } as never,
          storeTmuxSessionConfig: store,
          sessionNameStore: { get: (n) => names.get(n), set: (n, f) => void names.set(n, f) },
          watcher: { markSessionAsNew: () => {}, refreshTmuxPaths: async () => {} },
          log: () => {},
        },
        { workingDir: dir, startCli: false }
      );
      expect(fs.readFileSync(path.join(existing, 'settings.json'), 'utf-8')).toBe(old);
      expect(createSession).toHaveBeenLastCalledWith('proj2', dir, false, {
        permissionMode: undefined,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
