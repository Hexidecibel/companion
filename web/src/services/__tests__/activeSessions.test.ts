import { beforeEach, describe, expect, it } from 'vitest';
import type { PendingPrompt, SessionSummary } from '../../types';
import { ACTIVE_WINDOW_MS, isActiveSession, serverClock, stepActive, type ActiveFacts } from '../activeSessions';
import { doneWith, isPinned, markUsed, resetActiveStoreCache, setPinned, usedAt } from '../activeStore';
import { isMarkedDone, resetMarkedDoneCache } from '../markedDone';
import { missionKey } from '../missionOrder';

const NOW = 1_800_000_000_000;
const OLD = NOW - ACTIVE_WINDOW_MS - 1;
const s = (p: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 'x', name: 'x', projectPath: '/p/x', status: 'idle', lastActivity: OLD, ...p,
});
const active = (session: SessionSummary, p: Partial<ActiveFacts> = {}, serverNow = NOW) =>
  isActiveSession({ session, unseen: false, pinned: false, done: false, ...p }, NOW, serverNow);

describe('isActiveSession', () => {
  it('working, needs you, finished and unseen: whatever their age', () => {
    expect(active(s({ status: 'working' }))).toBe(true);
    expect(active(s({ status: 'waiting', attention: 'needs_you' }))).toBe(true);
    expect(active(s({ status: 'waiting' }))).toBe(true); // older daemon
    expect(active(s({ status: 'waiting', attention: 'done' }), { unseen: true })).toBe(true);
    expect(active(s({ status: 'error' }), { unseen: true })).toBe(true);
  });

  it('old and looked at: not active', () => {
    expect(active(s())).toBe(false);
    expect(active(s({ status: 'waiting', attention: 'done' }))).toBe(false);
    expect(active(s({ status: 'error' }))).toBe(false);
  });

  it('activity within the window keeps it, also after it was viewed', () => {
    expect(active(s({ lastActivity: NOW - ACTIVE_WINDOW_MS + 1 }))).toBe(true);
    expect(active(s({ status: 'waiting', attention: 'done', lastActivity: NOW - 60_000 }))).toBe(true);
    expect(active(s({ lastActivity: NOW - ACTIVE_WINDOW_MS }))).toBe(false);
  });

  it('pinned stays; used here within the window stays', () => {
    expect(active(s(), { pinned: true })).toBe(true);
    expect(active(s({ inactive: true }), { pinned: true })).toBe(true);
    expect(active(s(), { usedAt: NOW - 1000 })).toBe(true);
    expect(active(s(), { usedAt: OLD })).toBe(false);
  });

  it('done with it: out, unless it works again', () => {
    expect(active(s({ lastActivity: NOW }), { done: true, usedAt: NOW })).toBe(false);
    expect(active(s({ status: 'waiting' }), { done: true })).toBe(false);
    expect(active(s({ status: 'working' }), { done: true })).toBe(true);
  });

  it('closed sessions are not active; an empty chat is not by age', () => {
    expect(active(s({ inactive: true, lastActivity: NOW }))).toBe(false);
    expect(active(s({ lastActivity: 0 }))).toBe(false);
  });

  it('a server clock ahead of ours is measured by itself', () => {
    const day = 24 * 3_600_000;
    const sessions = [s({ lastActivity: NOW + day }), s({ lastActivity: NOW + day - 5 * 3_600_000 })];
    const clock = serverClock(sessions, NOW);
    expect(sessions.map((x) => active(x, {}, clock))).toEqual([true, false]);
    expect(serverClock([s()], NOW)).toBe(NOW);
  });
});

describe('stepActive', () => {
  const list = ['a', 'b', 'c'].map((key) => ({ key }));
  it('goes to the neighbour and round at the ends', () => {
    expect(stepActive(list, 'a', 1)?.key).toBe('b');
    expect(stepActive(list, 'c', 1)?.key).toBe('a');
    expect(stepActive(list, 'a', -1)?.key).toBe('c');
  });
  it('from a session in Others: the first or the last', () => {
    expect(stepActive(list, 'z', 1)?.key).toBe('a');
    expect(stepActive(list, 'z', -1)?.key).toBe('c');
  });
  it('one or none: nowhere', () => {
    expect(stepActive([{ key: 'a' }], 'a', 1)).toBeNull();
    expect(stepActive([], 'a', -1)).toBeNull();
  });
});

describe('done, then something new', () => {
  beforeEach(() => {
    localStorage.clear();
    resetActiveStoreCache();
    resetMarkedDoneCache();
  });
  const key = missionKey('srv', 'x');
  const prompt = (signature: string): PendingPrompt => ({ kind: 'choice', question: 'Ship?', options: [{ label: 'Yes' }], signature });
  const isIn = (session: SessionSummary) =>
    active(session, { pinned: isPinned(key), done: isMarkedDone('srv', session), usedAt: usedAt(key) });

  it('takes the pin and the use stamp off, and holds while nothing changes', () => {
    const session = s({ status: 'waiting', attention: 'done', lastActivity: NOW });
    setPinned('srv', 'x', true);
    markUsed([key], NOW);
    expect(isIn(session)).toBe(true);
    doneWith('srv', session, NOW);
    expect(isPinned(key)).toBe(false);
    expect(isIn(session)).toBe(false);
    resetActiveStoreCache();
    resetMarkedDoneCache(); // a restart
    expect(isIn({ ...session })).toBe(false);
  });

  it.each<[string, Partial<SessionSummary>]>([
    ['new activity', { lastActivity: NOW + 1 }],
    ['working', { status: 'working' }],
    ['a prompt', { status: 'waiting', attention: 'needs_you', pendingPrompt: prompt('p1') }],
    ['a question without a readable prompt', { status: 'waiting', attention: 'needs_you' }],
  ])('%s brings it back', (_what, change) => {
    const session = s({ status: 'waiting', attention: 'done', lastActivity: NOW });
    doneWith('srv', session, NOW);
    expect(isIn(session)).toBe(false);
    expect(isIn({ ...session, ...change })).toBe(true);
  });

  it('another prompt than the one put away brings it back', () => {
    const session = s({ status: 'waiting', attention: 'needs_you', pendingPrompt: prompt('p1') });
    doneWith('srv', session, NOW);
    expect(isIn({ ...session })).toBe(false);
    expect(isIn({ ...session, pendingPrompt: prompt('p2') })).toBe(true);
  });

  it('pinning takes "done" back', () => {
    const session = s({ lastActivity: NOW });
    doneWith('srv', session, NOW);
    setPinned('srv', 'x', true);
    setPinned('srv', 'x', false);
    expect(isIn(session)).toBe(true);
  });

  it('survives junk in storage', () => {
    localStorage.setItem('companion_pinned_sessions', '{"a":1}');
    localStorage.setItem('companion_sessions_used', '[1');
    expect(isPinned(key)).toBe(false);
    expect(usedAt(key)).toBeUndefined();
  });
});
