/**
 * Groups sessions by project, from their folders alone. Worktrees belong to the
 * project they were made from:
 *   /src/acme-worktrees/acme-site, /src/acme-worktrees/acme-api  -> acme
 *   /src/acme/.claude/worktrees/login, /src/acme/.worktrees/x    -> acme
 * Then: a folder inside another session's project joins it, and projects that
 * would stand alone share a group with others in the same parent folder, unless
 * that is just where the user keeps all code (home, src, projects). Pure.
 */

export interface Grouped<T> {
  /** Project name; null for sessions that stand alone. */
  name: string | null;
  items: T[];
}

interface Place {
  serverId: string;
  projectPath: string;
}

/** Folders that hold unrelated projects: sharing one says nothing. */
const SHELVES = new Set([
  'src', 'source', 'sources', 'code', 'projects', 'project', 'repos', 'repo', 'git', 'github', 'dev', 'develop',
  'development', 'work', 'workspace', 'workspaces', 'local', 'apps', 'documents', 'desktop', 'tmp', 'temp', 'home',
  'users', 'worktrees', '.worktrees', 'opt', 'srv', 'var', 'mnt', 'media', 'data',
]);
const WORKTREES_DIR = /^\.?worktrees?$/i;
const WORKTREES_SUFFIX = /^(.+?)[-_.]worktrees?$/i;

const split = (path: string): string[] => path.split(/[\\/]+/).filter(Boolean);
/** /home/me, /Users/me, C:\Users\me, /root */
const isHome = (parts: string[]): boolean =>
  /^(home|users)$/i.test(parts[parts.length - 2] ?? '') || (parts.length === 1 && parts[0] === 'root');
const isShelf = (parts: string[]): boolean =>
  parts.length === 0 || isHome(parts) || SHELVES.has(parts[parts.length - 1].toLowerCase());

/** The project folder a session's folder belongs to, as path parts. */
export function projectRoot(path: string): string[] {
  const parts = split(path);
  for (let i = parts.length - 1; i > 0; i--) {
    if (WORKTREES_DIR.test(parts[i])) {
      // Inside a tool's own folder (.claude/worktrees): the project is above that.
      const root = parts.slice(0, parts[i - 1].startsWith('.') ? i - 1 : i);
      if (!isShelf(root)) return root;
      // ~/worktrees/acme/login: one folder per project. ~/worktrees/login: no way to tell.
      return parts.length > i + 2 ? parts.slice(0, i + 2) : parts;
    }
    const m = WORKTREES_SUFFIX.exec(parts[i]);
    if (m) return [...parts.slice(0, i), m[1]];
  }
  return parts;
}

const id = (serverId: string, parts: string[]) => JSON.stringify([serverId, ...parts]);

/** Groups in the order of their first item; the ones that stand alone come first, without a name. */
export function groupByProject<T extends Place>(items: readonly T[]): Grouped<T>[] {
  const placed = items.map((item) => ({ item, root: projectRoot(item.projectPath) }));

  // A folder inside another session's project belongs to that project.
  const roots = new Set(placed.map((p) => id(p.item.serverId, p.root)));
  for (const p of placed) {
    for (let n = 1; n < p.root.length; n++) {
      const above = p.root.slice(0, n);
      if (!isShelf(above) && roots.has(id(p.item.serverId, above))) {
        p.root = above;
        break;
      }
    }
  }

  // Alone: together with the neighbours in the same parent folder.
  const count = (key: (p: (typeof placed)[number]) => string) => {
    const n = new Map<string, number>();
    for (const p of placed) n.set(key(p), (n.get(key(p)) ?? 0) + 1);
    return n;
  };
  const rootKey = (p: (typeof placed)[number]) => id(p.item.serverId, p.root);
  const parentKey = (p: (typeof placed)[number]) => id(p.item.serverId, p.root.slice(0, -1));
  const perRoot = count(rootKey);
  const perParent = new Map<string, number>();
  const alone = (p: (typeof placed)[number]) => perRoot.get(rootKey(p)) === 1 && !isShelf(p.root.slice(0, -1));
  const loners = placed.filter(alone);
  for (const p of loners) perParent.set(parentKey(p), (perParent.get(parentKey(p)) ?? 0) + 1);
  for (const p of loners) if (perParent.get(parentKey(p))! > 1) p.root = p.root.slice(0, -1);

  // The same project on two servers is one group; two of the same name on one server are not.
  const named = new Map<string, Map<string, Set<string>>>();
  for (const p of placed) {
    const name = (p.root[p.root.length - 1] ?? '').toLowerCase();
    const servers = named.get(name) ?? new Map<string, Set<string>>();
    named.set(name, servers);
    servers.set(p.item.serverId, (servers.get(p.item.serverId) ?? new Set()).add(rootKey(p)));
  }
  const groups = new Map<string, Grouped<T>>();
  for (const p of placed) {
    const label = p.root[p.root.length - 1] ?? '';
    const servers = named.get(label.toLowerCase())!;
    const unique = label !== '' && [...servers.values()].every((r) => r.size === 1);
    const key = unique ? `name:${label.toLowerCase()}` : rootKey(p);
    const g = groups.get(key) ?? { name: label || null, items: [] };
    groups.set(key, g);
    g.items.push(p.item);
  }

  const all = [...groups.values()];
  const single = all.filter((g) => g.items.length === 1 || g.name === null).flatMap((g) => g.items);
  const rest = all.filter((g) => g.items.length > 1 && g.name !== null);
  return [...(single.length ? [{ name: null, items: single }] : []), ...rest];
}
