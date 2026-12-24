/**
 * A file rewritten at the same size in the same instant as the commit looks
 * unchanged to git by its stat data. Git hashes such files again when their
 * mtime is not older than the index file: the private copy must keep that time.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { GitRunner } from '../git-runner';
import { snapshotTree } from '../snapshot';
import { commitAll, initRepo } from './helpers';

it('a snapshot sees a same-size edit made in the instant of the commit', async () => {
  const repo = initRepo();
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('config', 'core.trustctime', 'false');
  const file = path.join(repo, 's.txt');
  const index = path.join(repo, '.git', 'index');
  const at = new Date(Math.floor(Date.now() / 1000) * 1000 - 5000);
  fs.writeFileSync(file, 'two\n');
  fs.utimesSync(file, at, at);
  commitAll(repo);
  fs.writeFileSync(file, 'TWO\n');
  fs.utimesSync(file, at, at);
  fs.utimesSync(index, at, at);

  const tree = await snapshotTree(new GitRunner(), {
    root: repo,
    head: git('rev-parse', 'HEAD').trim(),
    indexPath: index,
  } as Parameters<typeof snapshotTree>[1]);
  expect(git('show', `${tree}:s.txt`)).toBe('TWO\n');
});
