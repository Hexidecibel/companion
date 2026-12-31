import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerSummary, SessionSummary } from '../../types';

vi.mock('../../services/ConnectionManager', () => ({
  connectionManager: { getConnection: () => null },
}));
vi.mock('../babysit/BabysitBadge', () => ({ BabysitBadge: () => null }));

import { MissionControl } from '../mission/MissionControl';
import { NeedsYouChip } from '../mission/NeedsYouChip';
import { SwitchSheet } from '../mission/SwitchSheet';
import { missionKey } from '../../services/missionOrder';
import { resetMission, WithSessions } from '../../test/mission';

const NOW = Date.now();
const HOUR = 3_600_000;
const s = (id: string, p: Partial<SessionSummary> = {}): SessionSummary => ({
  id, name: id, projectPath: `/p/${id}`, status: 'idle', lastActivity: NOW - 60_000, ...p,
});
const old = (id: string, p: Partial<SessionSummary> = {}) => s(id, { lastActivity: NOW - 9 * HOUR, ...p });
const summary = (serverId: string, sessions: SessionSummary[]): ServerSummary =>
  ({ serverId, sessions } as unknown as ServerSummary);
const one = (...sessions: SessionSummary[]) => new Map([['a', summary('a', sessions)]]);
const NAMES = new Map([['a', 'hub'], ['b', 'mac']]);

const texts = (testId: string, sel: string) => screen.queryAllByTestId(testId).map((el) => el.querySelector(sel)?.textContent);
const names = () => texts('mission-tile', '.mission-tile__name');
const quiet = () => texts('mission-quiet', '.mission-quiet__name');
const row = (key: string) => document.querySelector(`[data-session-key="${key}"]`) as HTMLElement;
const others = () => screen.getByRole('button', { name: /^Others/ });
const menu = (key: string, item: string) => {
  fireEvent.contextMenu(row(key));
  fireEvent.click(screen.getByRole('button', { name: item }));
};

function Overview({ summaries, onOpen = () => {} }: { summaries: Map<string, ServerSummary>; onOpen?: (a: string, b: string, c: boolean) => void }) {
  return (
    <WithSessions summaries={summaries} onOpen={onOpen}>
      {(list) => <MissionControl summaries={summaries} list={list} serverNames={NAMES} onOpenSession={onOpen} />}
    </WithSessions>
  );
}

describe('overview: Active', () => {
  beforeEach(resetMission);

  it('orders new sessions by recent activity, then keeps that order', () => {
    const { rerender } = render(<Overview summaries={one(s('old', { lastActivity: NOW - 600_000 }), s('new', { lastActivity: NOW - 1000 }))} />);
    expect(names()).toEqual(['new', 'old']);
    rerender(<Overview summaries={one(s('old', { status: 'working', lastActivity: NOW }), s('new', { lastActivity: NOW - 1000 }))} />);
    expect(names()).toEqual(['new', 'old']);
  });

  it('server names only when sessions are on two or more servers', () => {
    const { rerender } = render(<Overview summaries={one(s('x'))} />);
    expect(screen.queryByText('hub')).toBeNull();
    rerender(<Overview summaries={new Map([...one(s('x')), ['b', summary('b', [s('y')])]])} />);
    expect(screen.getByText('hub')).toBeTruthy();
    expect(screen.getByText('mac')).toBeTruthy();
  });

  it('"Needs you" strip counts waiting sessions and highlights the next one', () => {
    const { container } = render(<Overview summaries={one(
      s('w1', { status: 'waiting', waitingSince: NOW - 5000 }), s('busy', { status: 'working' }), s('w2', { status: 'waiting', waitingSince: NOW - 9000 }),
    )} />);
    expect(screen.getByText('w2, w1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /2 need you/ }));
    expect(container.querySelector('.mission-tile--highlight')?.getAttribute('data-session-key')).toBe('a:w2');
  });

  it('no strip when nothing waits; says so when nothing is active', () => {
    render(<Overview summaries={one(old('x'))} />);
    expect(screen.queryByRole('button', { name: /need/ })).toBeNull();
    expect(screen.getByText(/Nothing active right now/)).toBeTruthy();
  });

  it('tap, Enter and Space open; the menu button does not', () => {
    const onOpen = vi.fn();
    render(<Overview summaries={one(s('x', { status: 'waiting' }))} onOpen={onOpen} />);
    fireEvent.click(row('a:x'));
    fireEvent.keyDown(row('a:x'), { key: 'Enter' });
    fireEvent.keyDown(row('a:x'), { key: ' ' });
    expect(onOpen.mock.calls).toEqual(Array(3).fill(['a', 'x', true]));
    fireEvent.click(screen.getByRole('button', { name: 'Menu for x' }));
    expect(onOpen).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('button', { name: 'Pin to Active' })).toBeTruthy();
  });

  it('arrow keys walk through the rows and do not reach the page', () => {
    const page = vi.fn();
    document.addEventListener('keydown', page);
    render(<Overview summaries={one(s('x', { lastActivity: NOW }), s('y'))} />);
    row('a:x').focus();
    fireEvent.keyDown(row('a:x'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(row('a:y'));
    expect(page).not.toHaveBeenCalled();
    document.removeEventListener('keydown', page);
  });

  it('pin, move and "Done with this" from the menu', () => {
    const summaries = one(s('x', { lastActivity: NOW }), s('y', { lastActivity: NOW - 1 }), old('z'));
    render(<Overview summaries={summaries} />);
    menu('a:x', 'Move down');
    expect(names()).toEqual(['y', 'x']);
    menu('a:y', 'Done with this');
    expect(names()).toEqual(['x']);
    fireEvent.click(others());
    expect(quiet()).toEqual(['y', 'z']);
    menu('a:z', 'Pin to Active');
    expect(names()).toEqual(['x', 'z']);
    menu('a:y', 'Back to Active');
    // Back so soon, it still has its old place.
    expect(names()).toEqual(['y', 'x', 'z']);
    fireEvent.contextMenu(row('a:y'));
    expect((screen.getByRole('button', { name: 'Move up' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a working session cannot be put away', () => {
    render(<Overview summaries={one(s('x', { status: 'working' }))} />);
    fireEvent.contextMenu(row('a:x'));
    expect((screen.getByRole('button', { name: 'Done with this' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a session put away leaves the strip, and a new prompt brings it back', () => {
    const w = (signature: string) => one(s('w', { status: 'waiting', pendingPrompt: { kind: 'choice', question: 'Ship it?', options: [{ label: 'Yes' }, { label: 'No' }], signature } }));
    const { rerender } = render(<Overview summaries={w('p1')} />);
    menu('a:w', 'Done with this');
    expect(names()).toEqual([]);
    expect(screen.queryByRole('button', { name: /need you/ })).toBeNull();
    rerender(<Overview summaries={w('p1')} />);
    expect(names()).toEqual([]);
    rerender(<Overview summaries={w('p2')} />);
    expect(names()).toEqual(['w']);
    expect(screen.getByText('Ship it?')).toBeTruthy();
  });
});

describe('overview: Others', () => {
  beforeEach(resetMission);
  const many = one(
    s('now'),
    old('acme-site', { projectPath: '/src/acme-worktrees/acme-site' }), old('acme-api', { projectPath: '/src/acme-worktrees/acme-api' }),
    old('kiln', { projectPath: '/src/kiln' }),
  );

  it('one line until opened, and remembered', () => {
    const { unmount } = render(<Overview summaries={many} />);
    expect(others().textContent).toBe('Others (3)');
    expect(others().getAttribute('aria-expanded')).toBe('false');
    expect(quiet()).toEqual([]);
    fireEvent.click(others());
    expect(quiet()).toEqual(['kiln', 'acme-site', 'acme-api']);
    expect(document.querySelectorAll('.mission-group')).toHaveLength(1);
    expect(document.querySelector('.mission-group')?.textContent).toBe('acme2');
    unmount();
    render(<Overview summaries={many} />);
    expect(quiet()).toHaveLength(3);
  });

  it('search finds in every group, by name or folder, and names matches in Active', () => {
    render(<Overview summaries={many} />);
    fireEvent.click(others());
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: 'API' } });
    expect(quiet()).toEqual(['acme-api']);
    fireEvent.change(box, { target: { value: 'worktrees site' } });
    expect(quiet()).toEqual(['acme-site']);
    fireEvent.change(box, { target: { value: 'now' } });
    expect(quiet()).toEqual([]);
    expect(screen.getByText('No match in Others. In Active: now')).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(quiet()).toHaveLength(3);
  });

  it('a session that does something moves to Active by itself', () => {
    const { rerender } = render(<Overview summaries={one(s('now'), old('z'))} />);
    fireEvent.click(others());
    expect(quiet()).toEqual(['z']);
    rerender(<Overview summaries={one(s('now'), old('z', { status: 'working', lastActivity: NOW }))} />);
    expect(names()).toEqual(['now', 'z']);
    expect(screen.queryByRole('button', { name: /^Others/ })).toBeNull();
  });
});

describe('switch sheet', () => {
  beforeEach(resetMission);
  const prompt = { kind: 'choice' as const, question: 'Ship it?', options: [{ label: 'Yes' }, { label: 'No' }], signature: 'p' };
  const show = (current: string, onOpen = vi.fn(), onClose = vi.fn()) => {
    const summaries = one(s('x', { lastActivity: NOW }), s('w', { status: 'waiting', pendingPrompt: prompt }), old('z'), old('y'));
    render(
      <WithSessions summaries={summaries}>
        {(list) => <SwitchSheet list={list} serverNames={NAMES} currentKey={missionKey('a', current)} onOpen={onOpen} onClose={onClose} />}
      </WithSessions>,
    );
    return { onOpen, onClose, sheet: screen.getByRole('dialog', { name: 'Switch session' }) };
  };

  it('the same Active list, the current one marked and focused, one tap switches', () => {
    const { onOpen, sheet } = show('x');
    expect(names()).toEqual(['x', 'w']);
    expect(row('a:x').getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(row('a:x'));
    expect(within(sheet).getByText('Current')).toBeTruthy();
    fireEvent.click(row('a:w'));
    expect(onOpen).toHaveBeenCalledWith('a', 'w', true);
  });

  it('shows the question but never answers from here', () => {
    show('x');
    expect(screen.getByText('Ship it?')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull();
  });

  it('a current session from Others is in sight although Others is folded', () => {
    show('z');
    expect(quiet()).toEqual(['z']);
    expect(row('a:z').getAttribute('aria-current')).toBe('true');
    fireEvent.click(others());
    expect(quiet()).toEqual(['z', 'y']);
  });

  it('Escape closes it, but first a menu in it', () => {
    const { onClose, sheet } = show('x');
    fireEvent.contextMenu(row('a:w'));
    fireEvent.keyDown(row('a:w'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('NeedsYouChip', () => {
  beforeEach(() => {
    resetMission();
  });
  const sums = new Map([
    ['a', summary('a', [
      s('cur', { status: 'waiting', waitingSince: NOW - 99_000 }),
      s('w1', { status: 'waiting', waitingSince: NOW - 3 * 60_000 }),
    ])],
    ['b', summary('b', [s('w2', { status: 'waiting', waitingSince: NOW - 10 * 60_000 })])],
  ]);

  it('does not count sessions that are just done', () => {
    const m = new Map([['a', summary('a', [s('d', { status: 'waiting', attention: 'done' })])]]);
    const { container } = render(<NeedsYouChip summaries={m} current={null} onJump={() => {}} />);
    expect(container.innerHTML).toBe('');
  });

  it('hides when nothing else waits', () => {
    const only = new Map([['a', summary('a', [s('cur', { status: 'waiting' })])]]);
    const { container } = render(<NeedsYouChip summaries={only} current={{ serverId: 'a', sessionId: 'cur' }} onJump={() => {}} />);
    expect(container.innerHTML).toBe('');
  });

  it('counts across servers, skips the current one, tap jumps to the oldest', () => {
    const onJump = vi.fn();
    render(<NeedsYouChip summaries={sums} current={{ serverId: 'a', sessionId: 'cur' }} onJump={onJump} now={NOW} />);
    expect(screen.getByText('2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /2 need you/ }));
    expect(onJump).toHaveBeenCalledWith('b', 'w2');
  });

  it('long-press lists them; picking one jumps there', () => {
    vi.useFakeTimers();
    try {
      const onJump = vi.fn();
      render(<NeedsYouChip summaries={sums} current={{ serverId: 'a', sessionId: 'cur' }} onJump={onJump} now={NOW} />);
      const chip = screen.getByRole('button', { name: /2 need you/ });
      fireEvent.touchStart(chip);
      act(() => { vi.advanceTimersByTime(600); });
      fireEvent.touchEnd(chip);
      fireEvent.click(chip); // the click after a long press does not jump
      expect(onJump).not.toHaveBeenCalled();
      const items = screen.getAllByRole('menuitem').filter((i) => i.classList.contains('needs-you-list__item'));
      expect(items.map((i) => i.textContent)).toEqual(['w210m', 'w13m']);
      fireEvent.click(items[1]);
      expect(onJump).toHaveBeenCalledWith('a', 'w1');
      expect(screen.queryByRole('menu')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('NeedsYouChip: done', () => {
  beforeEach(resetMission);

  it('the list offers Done, which drops it from the count', () => {
    vi.useFakeTimers();
    try {
      const sums = new Map([['a', summary('a', [
        s('w1', { status: 'waiting', waitingSince: NOW - 60_000 }),
        s('w2', { status: 'waiting', waitingSince: NOW - 120_000 }),
      ])]]);
      render(<NeedsYouChip summaries={sums} current={null} onJump={() => {}} now={NOW} />);
      const chip = screen.getByRole('button', { name: /2 need you/ });
      fireEvent.contextMenu(chip);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Mark w2 done' }));
      expect(screen.getByRole('button', { name: /1 needs you/ })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
