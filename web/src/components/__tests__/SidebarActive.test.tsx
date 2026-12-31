import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveSession, ServerSummary, SessionSummary } from '../../types';

const snaps = [
  { serverId: 'a', serverName: 'Hub', state: { status: 'connected' } },
  { serverId: 'b', serverName: 'Mac', state: { status: 'connected' } },
];
vi.mock('../../services/ConnectionManager', () => ({ connectionManager: { getConnection: () => null } }));
vi.mock('../../hooks/useConnections', () => ({ useConnections: () => ({ snapshots: snaps }) }));
vi.mock('../../hooks/useServers', () => ({ useServers: () => ({ getServer: () => undefined, toggleEnabled: vi.fn(), deleteServer: vi.fn() }) }));
vi.mock('../../hooks/useConnectionHealth', () => ({ useConnectionHealth: () => [] }));
vi.mock('../herald/HeraldLauncher', () => ({ HeraldLauncher: () => null }));
vi.mock('../../context/HeraldContext', () => ({ useHeraldUi: () => ({ off: true }) }));
vi.mock('../agents/AgentsNavButton', () => ({ AgentsNavButton: () => null }));
vi.mock('../review/ReviewSidebarPill', () => ({ ReviewSidebarPill: () => null }));
vi.mock('../babysit/BabysitBadge', () => ({ BabysitBadge: () => null }));

import { SessionSidebar } from '../SessionSidebar';
import { missionKey } from '../../services/missionOrder';
import { resetMission, WithSessions } from '../../test/mission';

const NOW = Date.now();
const s = (id: string, ago: number, p: Partial<SessionSummary> = {}): SessionSummary => ({
  id, name: id, projectPath: '/src/acme', status: 'idle', lastActivity: NOW - ago, ...p,
});
const HOUR = 3_600_000;
const summaries = new Map([
  ['a', { sessions: [s('one', 2000), s('two', 9 * HOUR), s('three', 10 * HOUR)] } as unknown as ServerSummary],
  // The same id on another server is another session.
  ['b', { sessions: [s('one', 1000)] } as unknown as ServerSummary],
]);

let order: ActiveSession[] = [];
function sidebar() {
  const onOrderChange = (o: ActiveSession[]) => { order = o; };
  const numbers = () => new Map(order.map((o, i) => [missionKey(o.serverId, o.sessionId), i + 1]));
  const ui = (show: boolean) => (
    <WithSessions summaries={summaries}>
      {(list) => (
        <SessionSidebar summaries={summaries} list={list} onOrderChange={onOrderChange} showJumpNumbers={show} jumpNumberMap={numbers()} activeSession={null} onSelectSession={vi.fn()} />
      )}
    </WithSessions>
  );
  const { rerender } = render(ui(false));
  return { hold: () => rerender(ui(true)) };
}
const rows = () => [...document.querySelectorAll('.sidebar-session')].map((r) => r.getAttribute('data-session-key'));
const badges = () => [...document.querySelectorAll('.sidebar-session')].map((r) => r.querySelector('.jump-badge')?.textContent ?? null);

describe('desktop sidebar', () => {
  beforeEach(resetMission);
  afterEach(cleanup);

  it('Active on top, no session twice, numbers as on screen', () => {
    const { hold } = sidebar();
    expect(rows()).toEqual([missionKey('b', 'one'), missionKey('a', 'one'), missionKey('a', 'two'), missionKey('a', 'three')]);
    expect(document.querySelectorAll('.sidebar-active .sidebar-session')).toHaveLength(2);
    expect(screen.getByText('All in Active')).toBeTruthy(); // Mac
    hold();
    expect(badges()).toEqual(['1', '2', '3', '4']);
    // Folded away: no number, and the key does nothing.
    fireEvent.click(document.querySelector('.sidebar-project-header')!);
    hold();
    expect(badges()).toEqual(['1', '2']);
    expect(order).toHaveLength(2);
  });

  it('amber only when it needs the user: finished is green, and grey once read', () => {
    const at = (id: string, p: Partial<SessionSummary>) => s(id, -1000, { status: 'waiting', ...p });
    const one = new Map([['a', { sessions: [
      at('asks', { attention: 'needs_you' }), at('finished', { attention: 'done' }), s('read', 5000, { status: 'waiting', attention: 'done' }),
      at('old daemon', {}),
    ] } as unknown as ServerSummary]]);
    render(
      <WithSessions summaries={one}>
        {(list) => <SessionSidebar summaries={one} list={list} activeSession={null} onSelectSession={vi.fn()} />}
      </WithSessions>,
    );
    const row = (id: string) => [...document.querySelectorAll('.sidebar-session')].find((r) => r.getAttribute('data-session-key') === missionKey('a', id))!;
    const looks = (id: string) => [row(id).querySelector('.status-dot')!.className.split(' ').pop(), row(id).classList.contains('sidebar-session-waiting'), !!row(id).querySelector('.sidebar-attention-badge')];
    expect(looks('asks')).toEqual(['status-dot-waiting', true, true]);
    expect(looks('finished')).toEqual(['status-dot-green', false, false]);
    expect(looks('read')).toEqual(['status-dot-gray', false, false]);
    expect(looks('old daemon')).toEqual(['status-dot-waiting', true, true]);
  });

  it('pin and done from the menu', () => {
    sidebar();
    const menu = (key: string, item: string) => {
      fireEvent.contextMenu([...document.querySelectorAll('.sidebar-session')].find((r) => r.getAttribute('data-session-key') === key)!);
      act(() => screen.getByRole('button', { name: item }).click());
    };
    menu(missionKey('a', 'three'), 'Pin to Active');
    menu(missionKey('b', 'one'), 'Done with this');
    expect(rows()).toEqual([missionKey('a', 'one'), missionKey('a', 'three'), missionKey('a', 'two'), missionKey('b', 'one')]);
  });
});
