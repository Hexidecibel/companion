import { mainRootFrom, ProjectResolver, projectIdFor } from '../projects';

describe('threads projects', () => {
  it('groups a worktree under its main repo via the common dir', () => {
    expect(mainRootFrom('/src/app', '/src/app/.git')).toBe('/src/app');
    expect(mainRootFrom('/src/app/.claude/worktrees/x', '/src/app/.git')).toBe('/src/app');
    expect(mainRootFrom('/src/wt', '.git')).toBe('/src/wt');
  });

  it('resolves git and non-git folders and caches', async () => {
    let calls = 0;
    const r = new ProjectResolver(async (cwd) => {
      calls++;
      if (cwd.startsWith('/src/app')) return { toplevel: cwd, commonDir: '/src/app/.git' };
      return null;
    });
    const a = await r.resolve('/src/app/wt1/');
    expect(a).toEqual({ id: projectIdFor('/src/app'), root: '/src/app', name: 'app', isGit: true });
    const plain = await r.resolve('/home/u/notes');
    expect(plain).toMatchObject({ root: '/home/u/notes', isGit: false, name: 'notes' });
    await r.resolve('/src/app/wt1');
    expect(calls).toBe(2);
    expect(projectIdFor('/src/app')).toMatch(/^proj_[0-9a-f]{12}$/);
  });
});
