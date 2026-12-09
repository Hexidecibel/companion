import type { SessionSummary } from '../types';

export interface NestedChild {
  session: SessionSummary;
  /** 1 = direct child of the top-level row. */
  depth: number;
}

export interface ThreadTree {
  /** Sessions shown as their own rows (no parent, or the parent is not in the list). */
  topLevel: SessionSummary[];
  /** Top-level session id -> its descendants, depth first, in input order. */
  childrenOf: Map<string, NestedChild[]>;
}

/**
 * Nests Codex-app child chats (summary `thread.parentId`) under their parent.
 * A child whose parent is not in `sessions` stays top level; cycles are cut.
 */
export function nestChildSessions(sessions: SessionSummary[]): ThreadTree {
  const ids = new Set(sessions.map((s) => s.id));
  const parentOf = (s: SessionSummary): string | undefined => {
    const p = s.thread?.parentId;
    return p && p !== s.id && ids.has(p) ? p : undefined;
  };
  const kids = new Map<string, SessionSummary[]>();
  for (const s of sessions) {
    const p = parentOf(s);
    if (!p) continue;
    const list = kids.get(p) ?? [];
    list.push(s);
    kids.set(p, list);
  }
  // A session is a root when it has no (present) parent, or sits on a parent cycle.
  const reachesRoot = (s: SessionSummary): boolean => {
    const seen = new Set<string>([s.id]);
    let cur: string | undefined = parentOf(s);
    while (cur) {
      if (seen.has(cur)) return false;
      seen.add(cur);
      const next = sessions.find((x) => x.id === cur);
      cur = next ? parentOf(next) : undefined;
    }
    return true;
  };
  const topLevel = sessions.filter((s) => !parentOf(s) || !reachesRoot(s));
  const childrenOf = new Map<string, NestedChild[]>();
  for (const root of topLevel) {
    const out: NestedChild[] = [];
    const visited = new Set<string>(topLevel.map((x) => x.id));
    const walk = (id: string, depth: number) => {
      for (const c of kids.get(id) ?? []) {
        if (visited.has(c.id)) continue;
        visited.add(c.id);
        out.push({ session: c, depth });
        walk(c.id, depth + 1);
      }
    };
    walk(root.id, 1);
    if (out.length) childrenOf.set(root.id, out);
  }
  return { topLevel, childrenOf };
}

/** Display title: stored thread title, then the friendly name, then the session name. */
export function sessionTitle(s: SessionSummary): string {
  return s.thread?.title || s.friendlyName || s.name;
}
