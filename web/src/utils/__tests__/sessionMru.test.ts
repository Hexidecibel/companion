import { describe, it, expect } from 'vitest';
import { pushMru, pruneMru, switcherOrder, previousSession, stepIndex, parseMru, MRU_CAP } from '../sessionMru';

const a = { serverId: 's1', sessionId: 'a' };
const b = { serverId: 's1', sessionId: 'b' };
const c = { serverId: 's2', sessionId: 'c' };
const aOther = { serverId: 's2', sessionId: 'a' };

describe('pushMru', () => {
  it('puts the entry first and dedupes', () => {
    expect(pushMru([a, b, c], c)).toEqual([c, a, b]);
    expect(pushMru([], a)).toEqual([a]);
  });
  it('keeps the same array when already first', () => {
    const list = [a, b];
    expect(pushMru(list, { ...a })).toBe(list);
  });
  it('distinguishes same session id on another server', () => {
    expect(pushMru([a], aOther)).toEqual([aOther, a]);
  });
  it('caps the list', () => {
    let list = [] as { serverId: string; sessionId: string }[];
    for (let i = 0; i < MRU_CAP + 5; i++) list = pushMru(list, { serverId: 's', sessionId: String(i) });
    expect(list).toHaveLength(MRU_CAP);
    expect(list[0].sessionId).toBe(String(MRU_CAP + 4));
  });
});

describe('pruneMru / switcherOrder / previousSession', () => {
  it('filters dead sessions', () => {
    expect(pruneMru([a, b, c], (e) => e.sessionId !== 'b')).toEqual([a, c]);
  });
  it('current first, then live MRU, then the rest', () => {
    expect(switcherOrder([b, c, a], a, [a, b, c, aOther])).toEqual([a, b, c, aOther]);
    // c is gone
    expect(switcherOrder([b, c, a], b, [a, b])).toEqual([b, a]);
    expect(switcherOrder([], null, [a, b])).toEqual([a, b]);
  });
  it('previous session skips current and dead ones', () => {
    expect(previousSession([a, c, b], a, [a, b])).toEqual(b);
    expect(previousSession([a], a, [a, b])).toBeNull();
  });
});

describe('stepIndex', () => {
  it('wraps both ways', () => {
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

describe('parseMru', () => {
  it('validates stored json', () => {
    expect(parseMru(null)).toEqual([]);
    expect(parseMru('nope')).toEqual([]);
    expect(parseMru('{}')).toEqual([]);
    expect(parseMru(JSON.stringify([a, { serverId: 1 }, null, b]))).toEqual([a, b]);
  });
});
