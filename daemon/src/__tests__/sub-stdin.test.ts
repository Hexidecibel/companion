import { trySub } from '../impact/sub';

describe('trySub input (stdin)', () => {
  it('feeds large input to the child on stdin and closes it', async () => {
    const big = 'line 😀 é\n'.repeat(20000); // ~260 KB, well past any argv/IPC limit
    const r = await trySub('test:cat', 'cat', [], { input: big, maxBuffer: 4 * 1024 * 1024 });
    expect(r.error).toBeNull();
    expect(r.stdout).toBe(big);
  });

  it('reports the exit status when the child ignores its input', async () => {
    const r = await trySub('test:false', 'false', [], { input: 'x'.repeat(200000) });
    expect(r.error).not.toBeNull();
    expect(r.code).toBe(1);
  });
});
