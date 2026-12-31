import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerSummary, SessionSummary } from '../../types';
import { ACTIVE_WINDOW_MS } from '../../services/activeSessions';
import { doneWith, resetActiveStoreCache, setPinned } from '../../services/activeStore';
import { markViewed, resetLastViewedCache } from '../../services/lastViewed';
import { resetMarkedDoneCache } from '../../services/markedDone';
import { missionKey, resetMissionOrderCache } from '../../services/missionOrder';
import { ACTIVE_ORDER_KEY, LEGACY_MISSION_ORDER_KEY } from '../../services/storageKeys';
import { useActiveSessions } from '../useActiveSessions';

const START = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const s = (id: string, ago: number, p: Partial<SessionSummary> = {}): SessionSummary => ({
  id, name: id, projectPath: `/p/${id}`, status: 'idle', lastActivity: Date.now() - ago, ...p,
});
const sums = (...sessions: SessionSummary[]) => new Map([['srv', { sessions } as unknown as ServerSummary]]);
type Props = { summaries: Map<string, ServerSummary>; open?: string | null; alwaysVisible?: boolean };

function start(props: Props) {
  const h = renderHook(({ summaries, open, alwaysVisible }: Props) =>
    useActiveSessions(summaries, open ? { serverId: 'srv', sessionId: open } : null, { alwaysVisible }), { initialProps: props });
  return {
    ...h,
    active: () => h.result.current.active.map((e) => e.session.id),
    others: () => h.result.current.others.map((e) => e.session.id),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  localStorage.clear();
  resetActiveStoreCache();
  resetLastViewedCache();
  resetMarkedDoneCache();
  resetMissionOrderCache();
});
afterEach(() => vi.useRealTimers());

describe('order', () => {
  it('a new active session joins at the end; needing the user moves nothing', () => {
    const a = s('a', MIN), b = s('b', 2 * MIN), old = s('old', 9 * HOUR);
    const h = start({ summaries: sums(a, b, old) });
    expect(h.active()).toEqual(['a', 'b']);
    expect(h.others()).toEqual(['old']);
    h.rerender({ summaries: sums(a, { ...b, status: 'waiting', attention: 'needs_you', lastActivity: Date.now() }, { ...old, status: 'working', lastActivity: Date.now() }) });
    expect(h.active()).toEqual(['a', 'b', 'old']);
    expect(h.result.current.active[1].state).toBe('needs_you');
  });

  it('moves within Active only, and remembers it', () => {
    const h = start({ summaries: sums(s('a', MIN), s('old', 9 * HOUR), s('b', 2 * MIN)) });
    act(() => h.result.current.move(missionKey('srv', 'b'), -1));
    expect(h.active()).toEqual(['b', 'a']);
    act(() => h.result.current.move(missionKey('srv', 'b'), -1));
    expect(h.active()).toEqual(['b', 'a']);
    h.unmount();
    resetMissionOrderCache();
    expect(start({ summaries: sums(s('a', MIN), s('b', 2 * MIN)) }).active()).toEqual(['b', 'a']);
  });

  it('starts from the saved order of older versions', () => {
    localStorage.setItem(LEGACY_MISSION_ORDER_KEY, JSON.stringify(['c', 'old', 'a'].map((id) => missionKey('srv', id))));
    const h = start({ summaries: sums(s('a', MIN), s('b', 2 * MIN), s('c', 3 * MIN), s('old', 9 * HOUR)) });
    expect(h.active()).toEqual(['c', 'a', 'b']);
    act(() => { vi.advanceTimersByTime(6000); });
    expect(JSON.parse(localStorage.getItem(ACTIVE_ORDER_KEY)!)).toEqual(['c', 'a', 'b'].map((id) => missionKey('srv', id)));
  });

  it('put away and back: at the end', () => {
    const a = s('a', MIN), b = s('b', 2 * MIN);
    const h = start({ summaries: sums(a, b) });
    act(() => doneWith('srv', a));
    expect(h.active()).toEqual(['b']);
    expect(h.result.current.others[0]).toMatchObject({ putAway: true });
    act(() => { vi.advanceTimersByTime(6000); });
    h.rerender({ summaries: sums({ ...a, lastActivity: Date.now() }, b) });
    expect(h.active()).toEqual(['b', 'a']);
  });
});

describe('crossing the line', () => {
  const almost = () => s('a', ACTIVE_WINDOW_MS - MIN);

  it('does not vanish while the list is on screen; it goes when the list is opened again', () => {
    const h = start({ summaries: sums(almost(), s('b', MIN)) });
    act(() => { vi.advanceTimersByTime(5 * MIN); });
    expect(h.active()).toEqual(['b', 'a']);
    act(() => h.result.current.settle());
    expect(h.active()).toEqual(['b']);
  });

  it('a pinned one never goes, one put away goes at once', () => {
    const a = almost(), b = s('b', MIN);
    const h = start({ summaries: sums(a, b) });
    act(() => setPinned('srv', 'a', true));
    act(() => { vi.advanceTimersByTime(5 * MIN); });
    act(() => h.result.current.settle());
    expect(h.active()).toEqual(['b', 'a']);
    act(() => doneWith('srv', b));
    expect(h.active()).toEqual(['a']);
  });

  it('desktop: goes when nobody touched anything for a minute', () => {
    const h = start({ summaries: sums(almost()), alwaysVisible: true });
    for (let i = 0; i < 6; i++) {
      act(() => { vi.advanceTimersByTime(30_000); });
      act(() => { window.dispatchEvent(new Event('pointermove')); });
    }
    expect(h.active()).toEqual(['a']);
    act(() => { vi.advanceTimersByTime(2 * MIN); });
    expect(h.active()).toEqual([]);
  });
});

describe('viewing and clocks', () => {
  it('reading last night\'s report does not take the session out of Active', () => {
    markViewed('srv', 'x', START - 24 * HOUR); // the store exists since yesterday
    localStorage.setItem('companion_last_viewed', JSON.stringify({ baseline: START - 24 * HOUR, seen: {} }));
    resetLastViewedCache();
    const report = s('a', 9 * HOUR, { status: 'waiting', attention: 'done' });
    const h = start({ summaries: sums(report) });
    expect(h.active()).toEqual(['a']);
    h.rerender({ summaries: sums(report), open: 'a' });
    act(() => markViewed('srv', 'a'));
    h.rerender({ summaries: sums(report), open: null });
    expect(h.active()).toEqual(['a']);
    expect(h.result.current.active[0].state).toBe('idle');
    act(() => { vi.advanceTimersByTime(ACTIVE_WINDOW_MS); });
    act(() => h.result.current.settle());
    expect(h.active()).toEqual([]);
  });

  it('only looking at a session in Others does not move it', () => {
    const summaries = sums(s('old', 9 * HOUR));
    const h = start({ summaries });
    h.rerender({ summaries, open: 'old' });
    h.rerender({ summaries, open: null });
    expect(h.others()).toEqual(['old']);
  });

  it('a server clock hours behind: what happens while we watch counts', () => {
    const behind = s('a', 9 * HOUR);
    const h = start({ summaries: sums(behind) });
    expect(h.active()).toEqual([]);
    act(() => { vi.advanceTimersByTime(20_000); });
    h.rerender({ summaries: sums({ ...behind, lastActivity: behind.lastActivity + 20_000 }) });
    expect(h.active()).toEqual(['a']);
  });

  it('a new empty chat is active; old activity learned after a long sleep is not', () => {
    const old = s('old', 20 * HOUR);
    const h = start({ summaries: sums(old) });
    act(() => { vi.advanceTimersByTime(20_000); });
    const fresh = s('fresh', 0, { lastActivity: 0 });
    h.rerender({ summaries: sums(old, fresh) });
    expect(h.active()).toEqual(['fresh']);
    vi.setSystemTime(START + 12 * HOUR); // no timer ran
    h.rerender({ summaries: sums({ ...old, lastActivity: START }, fresh) });
    act(() => h.result.current.settle());
    expect(h.active()).toEqual([]);
  });
});
