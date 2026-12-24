import { describe, expect, it } from 'vitest';
import type { ServerSummary, SessionSummary } from '../../types';
import { moodOf } from '../useSceneMood';

const at = (...list: Partial<SessionSummary>[]) => new Map([['a', { sessions: list.map((s, i) => ({ id: `s${i}`, ...s })) } as unknown as ServerSummary]]);
const step = (from: Partial<SessionSummary>, to: Partial<SessionSummary>) => moodOf(moodOf(new Map(), at(from)).now, at(to));

describe('moodOf', () => {
  it('works while any session works', () => {
    expect(moodOf(new Map(), at({ status: 'idle' }, { status: 'working' })).working).toBe(true);
    expect(moodOf(new Map(), at({ status: 'waiting' }, { status: 'error' })).working).toBe(false);
  });
  it('a turn ends when a working session is done', () => {
    expect(step({ status: 'working' }, { status: 'idle' }).finished).toBe(true);
    expect(step({ status: 'working' }, { status: 'waiting', attention: 'done' }).finished).toBe(true);
  });
  it('a question, an error, or a state seen for the first time is no end of a turn', () => {
    expect(step({ status: 'working' }, { status: 'waiting', attention: 'needs_you' }).finished).toBe(false);
    expect(step({ status: 'working' }, { status: 'waiting' }).finished).toBe(false);
    expect(step({ status: 'working' }, { status: 'error' }).finished).toBe(false);
    expect(moodOf(new Map(), at({ status: 'idle' })).finished).toBe(false);
    expect(step({ status: 'waiting' }, { status: 'idle' }).finished).toBe(false);
  });
});
