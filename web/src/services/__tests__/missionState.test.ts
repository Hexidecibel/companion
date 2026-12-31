import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '../../types';
import { missionState, needsYou } from '../missionState';

const s = (p: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 'x', name: 'x', projectPath: '/p/x', status: 'idle', lastActivity: 1000, ...p,
});

describe('missionState', () => {
  it('waiting + needs_you (prompt or question) -> needs_you', () => {
    const st = missionState(s({ status: 'waiting', attention: 'needs_you' }), false);
    expect(st).toBe('needs_you');
  });

  it('absent attention (older daemon): waiting counts as needs_you', () => {
    expect(needsYou(s({ status: 'waiting' }))).toBe(true);
    expect(missionState(s({ status: 'waiting' }), false)).toBe('needs_you');
  });

  it('done + unseen -> done; done + seen -> idle', () => {
    const done = s({ status: 'waiting', attention: 'done' });
    expect(needsYou(done)).toBe(false);
    expect(missionState(done, true)).toBe('done');
    expect(missionState(done, false)).toBe('idle');
  });

  it('working, idle and error are what they are', () => {
    expect(missionState(s({ status: 'working' }), false)).toBe('working');
    expect(missionState(s({ status: 'idle' }), true)).toBe('idle');
    expect(missionState(s({ status: 'error' }), false)).toBe('error');
  });
});

describe('missionState with a done mark', () => {
  it('a marked session reads as idle, even when it needs you or errored', () => {
    expect(missionState(s({ status: 'waiting', attention: 'needs_you' }), true, true)).toBe('idle');
    expect(missionState(s({ status: 'waiting', attention: 'done' }), true, true)).toBe('idle');
    expect(missionState(s({ status: 'error' }), false, true)).toBe('idle');
  });

  it('working still wins over a mark', () => {
    expect(missionState(s({ status: 'working' }), false, true)).toBe('working');
  });
});
