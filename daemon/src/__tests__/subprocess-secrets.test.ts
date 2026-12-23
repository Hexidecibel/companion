import { DAEMON_SECRET_NAMES } from '../daemon-secrets';
import { trackedExecAsync, trySub } from '../impact/sub';
import { ExecFileFn, GitRunner } from '../review/git-runner';
import { execRunner } from '../setup/checks';

/** Git hooks and npm install scripts are other people's code. */
describe("subprocesses do not get the daemon's own secrets", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    for (const n of DAEMON_SECRET_NAMES) process.env[n] = 'fake-value';
    process.env.SUBPROCESS_TEST_MARK = 'kept';
  });
  afterEach(() => {
    for (const n of [...DAEMON_SECRET_NAMES, 'SUBPROCESS_TEST_MARK']) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  });

  const names = (out: string) => out.split('\n').map((l) => l.split('=')[0]);
  const expectClean = (seen: string[]) => {
    expect(seen).toContain('SUBPROCESS_TEST_MARK');
    for (const n of DAEMON_SECRET_NAMES) expect(seen).not.toContain(n);
  };

  it('trySub', async () => expectClean(names((await trySub('t', 'env', [])).stdout)));

  it('trackedExecAsync (worktrees, merges, new projects)', async () =>
    expectClean(names((await trackedExecAsync('t')('env')).stdout)));

  it('setup checks', async () => expectClean(names((await execRunner('env', [], 5000)).stdout)));

  it('GitRunner', async () => {
    let env: NodeJS.ProcessEnv = {};
    const fn: ExecFileFn = (_file, _args, opts, cb) => {
      env = opts.env as NodeJS.ProcessEnv;
      cb(null, Buffer.from(''), Buffer.from(''));
      return { stdin: { end: () => undefined, on: () => undefined } } as never;
    };
    await new GitRunner({ execFileFn: fn }).run({ cwd: '/r', args: ['status'] });
    expectClean(Object.keys(env));
  });

  it('an env passed on purpose is used as is, and process.env is untouched', async () => {
    const r = await trySub('t', '/usr/bin/env', [], { env: { ANTHROPIC_API_KEY: 'chosen' } });
    expect(r.stdout).toContain('ANTHROPIC_API_KEY=chosen');
    expect(process.env.ANTHROPIC_API_KEY).toBe('fake-value');
  });
});
