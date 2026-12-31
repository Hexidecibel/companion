/**
 * What the desktop sidebar shows where: the Active sessions on top (all
 * servers, in the Active order), the rest under their server. Every session is
 * in one place only. Families stay together: a chat with its child chats, a
 * foreman with its workers; one active member brings them all to the top. Pure.
 */
import type { ActiveSession, SessionSummary, WorkGroup } from '../types';
import { missionKey } from '../services/missionOrder';
import { nestChildSessions, type NestedChild } from './threadTree';

export interface SidebarServer {
  serverId: string;
  /** Sorted and filtered, as they should appear. */
  sessions: SessionSummary[];
  /** Work groups shown under their foreman. */
  groups: WorkGroup[];
}

export interface SidebarRow {
  serverId: string;
  session: SessionSummary;
  children?: NestedChild[];
  group?: WorkGroup;
}

export interface SidebarProject {
  path: string;
  name: string;
  rows: SidebarRow[];
}

export interface SidebarSections {
  active: SidebarRow[];
  /** serverId -> projects with the rows that are not on top. */
  rest: Map<string, SidebarProject[]>;
}

export function sidebarSections(
  servers: readonly SidebarServer[],
  activeKeys: readonly string[],
  /** Sessions shown as workers of some group. */
  workerIds: ReadonlySet<string>,
): SidebarSections {
  const rank = new Map(activeKeys.map((k, i) => [k, i]));
  const top: { row: SidebarRow; at: number }[] = [];
  const rest = new Map<string, SidebarProject[]>();

  for (const { serverId, sessions, groups } of servers) {
    const byId = new Map(sessions.map((s) => [s.id, s]));
    const groupOf = new Map(groups.filter((g) => byId.has(g.foremanSessionId)).map((g) => [g.foremanSessionId, g]));
    const underForeman = new Set([...groupOf.values()].flatMap((g) => g.workers.map((w) => w.sessionId)));
    const rankOf = (id: string) => rank.get(missionKey(serverId, id)) ?? Infinity;
    // A worker without its foreman on screen is hidden, unless it is active.
    const tree = nestChildSessions(sessions.filter(
      (s) => !underForeman.has(s.id) && (!workerIds.has(s.id) || rankOf(s.id) < Infinity),
    ));
    const projects = new Map<string, SidebarProject>();
    for (const session of tree.topLevel) {
      const row: SidebarRow = { serverId, session, children: tree.childrenOf.get(session.id), group: groupOf.get(session.id) };
      const family = [session.id, ...(row.children ?? []).map((c) => c.session.id), ...(row.group?.workers ?? []).map((w) => w.sessionId)];
      const at = Math.min(...family.map(rankOf));
      if (at < Infinity) {
        top.push({ row, at });
        continue;
      }
      const path = session.projectPath || session.name;
      const project = projects.get(path) ?? { path, name: path.split('/').pop() || path, rows: [] };
      projects.set(path, project);
      project.rows.push(row);
    }
    rest.set(serverId, [...projects.values()]);
  }
  return { active: top.sort((a, b) => a.at - b.at).map((t) => t.row), rest };
}

export const projectKey = (path: string): string => `project:${path}`;
export const threadsKey = (row: SidebarRow): string => `threads:${row.serverId}:${row.session.id}`;

/**
 * The sessions in the order of their jump numbers: the Active ones as they
 * stand on screen, then every other visible row. Folded rows have no number.
 */
export function jumpOrder(sections: SidebarSections, activeKeys: readonly string[], folded: ReadonlySet<string>): ActiveSession[] {
  const isActive = new Set(activeKeys);
  const visible = (rows: readonly SidebarRow[]) => rows.flatMap((row) => [
    { serverId: row.serverId, sessionId: row.session.id },
    ...(folded.has(threadsKey(row)) ? [] : (row.children ?? []).map((c) => ({ serverId: row.serverId, sessionId: c.session.id }))),
  ]);
  const top = visible(sections.active);
  const first = top.filter((s) => isActive.has(missionKey(s.serverId, s.sessionId)));
  const context = top.filter((s) => !isActive.has(missionKey(s.serverId, s.sessionId)));
  const rest = [...sections.rest.values()].flatMap((projects) => projects.flatMap(
    (p) => (p.rows.length > 1 && folded.has(projectKey(p.path)) ? [] : visible(p.rows)),
  ));
  return [...first, ...context, ...rest];
}
