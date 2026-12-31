import { describe, expect, it } from 'vitest';
import type { SessionSummary, WorkGroup } from '../../types';
import { missionKey } from '../../services/missionOrder';
import { jumpOrder, projectKey, sidebarSections, threadsKey, type SidebarSections } from '../sidebarSections';

const s = (id: string, p: Partial<SessionSummary> = {}): SessionSummary => ({
  id, name: id, projectPath: '/src/acme', status: 'idle', lastActivity: 1, ...p,
});
const server = (serverId: string, sessions: SessionSummary[], groups: WorkGroup[] = []) => ({ serverId, sessions, groups });
const k = missionKey;
const top = (x: SidebarSections) => x.active.map((r) => `${r.serverId}/${r.session.id}`);
const rest = (x: SidebarSections) => [...x.rest].flatMap(([id, ps]) => ps.flatMap((p) => p.rows.map((r) => `${id}/${r.session.id}`)));
const order = (x: SidebarSections, keys: string[], folded: string[] = []) =>
  jumpOrder(x, keys, new Set(folded)).map((r) => `${r.serverId}/${r.sessionId}`);

describe('sidebarSections', () => {
  it('Active on top in its own order across servers, the rest below, nothing twice', () => {
    const keys = [k('b', '1'), k('a', '3')];
    const x = sidebarSections([server('a', [s('1'), s('2'), s('3')]), server('b', [s('1')])], keys, new Set());
    expect(top(x)).toEqual(['b/1', 'a/3']);
    expect(rest(x)).toEqual(['a/1', 'a/2']);
    const all = [...top(x), ...rest(x)];
    expect(new Set(all).size).toBe(all.length);
    expect(order(x, keys)).toEqual(['b/1', 'a/3', 'a/1', 'a/2']);
  });

  it('a chat and its child chats stay together; the active child gets its number first', () => {
    const child = s('kid', { thread: { parentId: 'main', title: 'Kid' } } as Partial<SessionSummary>);
    const keys = [k('a', 'kid')];
    const x = sidebarSections([server('a', [s('other'), s('main'), child])], keys, new Set());
    expect(top(x)).toEqual(['a/main']);
    expect(x.active[0].children?.map((c) => c.session.id)).toEqual(['kid']);
    expect(rest(x)).toEqual(['a/other']);
    expect(order(x, keys)).toEqual(['a/kid', 'a/main', 'a/other']);
    expect(order(x, keys, [threadsKey(x.active[0])])).toEqual(['a/main', 'a/other']);
  });

  it('an active worker brings its foreman; without a foreman on screen it stands alone', () => {
    const group = { id: 'g', foremanSessionId: 'boss', status: 'active', workers: [{ id: 'w', sessionId: 'worker' }] } as unknown as WorkGroup;
    const x = sidebarSections([server('a', [s('boss'), s('worker')], [group])], [k('a', 'worker')], new Set(['worker']));
    expect(top(x)).toEqual(['a/boss']);
    expect(x.active[0].group?.id).toBe('g');
    expect(rest(x)).toEqual([]);
    expect(top(sidebarSections([server('a', [s('worker')])], [k('a', 'worker')], new Set(['worker'])))).toEqual(['a/worker']);
    expect(rest(sidebarSections([server('a', [s('worker')])], [], new Set(['worker'])))).toEqual([]);
  });

  it('a folded project has no numbers', () => {
    const x = sidebarSections([server('a', [s('1'), s('2'), s('3', { projectPath: '/src/kiln' })])], [], new Set());
    expect(order(x, [], [projectKey('/src/acme')])).toEqual(['a/3']);
    // A project of one has no header to fold.
    expect(order(x, [], [projectKey('/src/kiln')])).toEqual(['a/1', 'a/2', 'a/3']);
  });
});
