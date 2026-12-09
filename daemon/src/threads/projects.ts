/**
 * Project = a repo / source folder: the main repo root (git toplevel; a linked
 * worktree is grouped under its main repo via --git-common-dir), else the
 * folder itself. Results are cached per folder for a minute.
 */
import * as path from 'path';
import { createHash } from 'crypto';
import { trySub } from '../impact/sub';

export interface ProjectRef {
  id: string;
  root: string;
  name: string;
  isGit: boolean;
}

export function projectIdFor(root: string): string {
  return 'proj_' + createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 12);
}

/** Main repo root from `rev-parse --show-toplevel --git-common-dir` (common dir resolved). */
export function mainRootFrom(toplevel: string, commonDir: string): string {
  const common = path.resolve(toplevel, commonDir);
  if (path.basename(common) === '.git') return path.dirname(common);
  return toplevel;
}

export function normalizeDir(dir: string): string {
  const r = path.resolve(dir);
  return r.length > 1 ? r.replace(/\/+$/, '') : r;
}

export type GitRootRunner = (
  cwd: string
) => Promise<{ toplevel: string; commonDir: string } | null>;

export const gitRootRunner: GitRootRunner = async (cwd) => {
  const r = await trySub(
    'git:rev-parse@threads',
    'git',
    ['rev-parse', '--show-toplevel', '--git-common-dir'],
    { cwd, timeoutMs: 3000 }
  );
  if (r.error) return null;
  const [toplevel, commonDir] = r.stdout.split('\n').map((l) => l.trim());
  if (!toplevel || !commonDir || !path.isAbsolute(toplevel)) return null;
  return { toplevel, commonDir };
};

const TTL_MS = 60_000;

export class ProjectResolver {
  private cache = new Map<string, { at: number; ref: ProjectRef }>();
  constructor(
    private run: GitRootRunner = gitRootRunner,
    private now: () => number = Date.now
  ) {}

  async resolve(dir: string): Promise<ProjectRef> {
    const cwd = normalizeDir(dir);
    const hit = this.cache.get(cwd);
    if (hit && this.now() - hit.at < TTL_MS) return hit.ref;
    const git = await this.run(cwd).catch(() => null);
    const root = git ? normalizeDir(mainRootFrom(git.toplevel, git.commonDir)) : cwd;
    const ref: ProjectRef = {
      id: projectIdFor(root),
      root,
      name: path.basename(root) || root,
      isGit: !!git,
    };
    this.cache.set(cwd, { at: this.now(), ref });
    return ref;
  }
}
