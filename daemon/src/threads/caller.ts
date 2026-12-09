/**
 * Which Companion session is calling the codex-app MCP tools.
 *
 * Order: an explicit session name (COMPANION_THREAD_SESSION) that exists >
 * the MCP server's pid ancestry (Codex starts MCP servers as its own children,
 * and Codex runs under the tmux pane's shell, so walking ppids from the MCP
 * pid reaches a pane_pid) > TMUX_PANE (only present when the agent passes it
 * to MCP servers; Codex passes a fixed env allowlist unless `env_vars` adds it).
 */
import * as fs from 'fs';
import { tryTmux } from '../impact/sub';
import type { ThreadCallerHint } from './protocol';

export interface PaneMap {
  /** pane_pid -> session name */
  byPid: Map<number, string>;
  /** "%12" -> session name */
  byPaneId: Map<string, string>;
}

export interface CallerResolution {
  sessionName: string | null;
  via: 'explicit' | 'pid' | 'pane' | 'none';
}

/** ppid from /proc/<pid>/stat content (field 4; comm may contain spaces / parens). */
export function parsePpid(stat: string): number | null {
  const close = stat.lastIndexOf(')');
  if (close < 0) return null;
  const rest = stat
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  const ppid = Number(rest[1]);
  return Number.isInteger(ppid) && ppid >= 0 ? ppid : null;
}

export function readPpidFromProc(pid: number): number | null {
  try {
    return parsePpid(fs.readFileSync(`/proc/${pid}/stat`, 'utf-8'));
  } catch {
    return null;
  }
}

/** First ancestor of `pid` (itself included) that is a tmux pane's process. */
export function findPaneAncestor(
  pid: number,
  byPid: Map<number, string>,
  readPpid: (pid: number) => number | null,
  maxDepth = 64
): string | null {
  let cur: number | null = pid;
  for (let i = 0; i < maxDepth && cur && cur > 1; i++) {
    const hit = byPid.get(cur);
    if (hit) return hit;
    cur = readPpid(cur);
  }
  return null;
}

export function parsePaneList(stdout: string): PaneMap {
  const byPid = new Map<number, string>();
  const byPaneId = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const [paneId, pid, ...nameParts] = line.split('\t');
    const name = nameParts.join('\t').trim();
    if (!paneId || !name) continue;
    const n = Number(pid);
    if (Number.isInteger(n) && n > 0) byPid.set(n, name);
    byPaneId.set(paneId.trim(), name);
  }
  return { byPid, byPaneId };
}

export async function listPanes(): Promise<PaneMap | null> {
  const r = await tryTmux(
    ['list-panes', '-a', '-F', '#{pane_id}\t#{pane_pid}\t#{session_name}'],
    'threads-caller',
    { timeoutMs: 3000 }
  );
  if (r.error) return null;
  return parsePaneList(r.stdout);
}

export async function resolveCallerSession(
  hint: ThreadCallerHint | undefined,
  deps: {
    listPanes: () => Promise<PaneMap | null>;
    readPpid?: (pid: number) => number | null;
  }
): Promise<CallerResolution> {
  if (!hint) return { sessionName: null, via: 'none' };
  const panes = await deps.listPanes();
  if (!panes) return { sessionName: null, via: 'none' };
  const names = new Set(panes.byPaneId.values());
  const explicit = typeof hint.sessionName === 'string' ? hint.sessionName.trim() : '';
  if (explicit && names.has(explicit)) return { sessionName: explicit, via: 'explicit' };
  if (typeof hint.pid === 'number' && Number.isInteger(hint.pid) && hint.pid > 1) {
    const hit = findPaneAncestor(hint.pid, panes.byPid, deps.readPpid ?? readPpidFromProc);
    if (hit) return { sessionName: hit, via: 'pid' };
  }
  const pane = typeof hint.tmuxPane === 'string' ? hint.tmuxPane.trim() : '';
  if (pane && panes.byPaneId.has(pane))
    return { sessionName: panes.byPaneId.get(pane)!, via: 'pane' };
  return { sessionName: null, via: 'none' };
}
