import { describe, expect, it } from 'vitest';
import { groupByProject, projectRoot } from '../projectGroups';

const at = (projectPath: string, serverId = 'srv') => ({ serverId, projectPath });
const shape = (items: ReturnType<typeof at>[]) =>
  groupByProject(items).map((g) => [g.name, g.items.map((i) => i.projectPath.split(/[\\/]/).pop())]);

describe('projectRoot', () => {
  it.each([
    ['/src/acme-worktrees/acme-site', '/src/acme'],
    ['/src/acme-worktrees', '/src/acme'],
    ['/src/acme.worktrees/login/web', '/src/acme'],
    ['/src/acme/.worktrees/login', '/src/acme'],
    ['/src/acme/.claude/worktrees/login', '/src/acme'],
    ['/src/acme/worktrees/login', '/src/acme'],
    ['/home/demo/worktrees/acme/login', '/home/demo/worktrees/acme'],
    ['/home/demo/worktrees/login', '/home/demo/worktrees/login'],
    ['C:\\work\\acme-worktrees\\api', 'C:/work/acme'],
    ['/src/acme/', '/src/acme'],
  ])('%s -> %s', (path, root) => {
    expect(projectRoot(path)).toEqual(root.split('/').filter(Boolean));
  });
});

describe('groupByProject', () => {
  it('worktrees and the project itself are one group', () => {
    expect(shape([
      at('/home/demo/src/acme-worktrees/acme-site'), at('/home/demo/src/acme-worktrees/acme-api'),
      at('/home/demo/src/acme'), at('/home/demo/src/acme/.claude/worktrees/fix'),
    ])).toEqual([['acme', ['acme-site', 'acme-api', 'acme', 'fix']]]);
  });

  it('single projects come first and have no header, also when only a home or src folder joins them', () => {
    expect(shape([
      at('/home/demo/src/acme'), at('/home/demo/src/orchard'), at('/home/demo/src/acme'), at('/home/demo/kiln'), at('/home/demo'),
    ])).toEqual([[null, ['orchard', 'kiln', 'demo']], ['acme', ['acme', 'acme']]]);
  });

  it('single projects in a folder of their own share it', () => {
    expect(shape([at('/src/acme-suite/site'), at('/src/acme-suite/api')])).toEqual([['acme-suite', ['site', 'api']]]);
  });

  it('a folder inside another session\'s project joins it', () => {
    expect(shape([at('/src/acme'), at('/src/acme/packages/web')])).toEqual([['acme', ['acme', 'web']]]);
  });

  it('the same project on two servers is one group; two of one name on one server are two', () => {
    expect(shape([at('/home/demo/src/acme', 'a'), at('/Users/demo/code/Acme', 'b')])).toEqual([['acme', ['acme', 'Acme']]]);
    expect(shape([at('/x/one/api'), at('/x/one/api'), at('/x/two/api'), at('/x/two/api')])).toEqual([['api', ['api', 'api']], ['api', ['api', 'api']]]);
  });

  it('nothing, and paths that say nothing', () => {
    expect(groupByProject([])).toEqual([]);
    expect(shape([at('/'), at('')])).toEqual([[null, ['', '']]]);
  });
});
