import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  missionKey, parseMissionKey, joinOrder, pruneOrder, moveInOrder, ORDER_MAX,
  loadMissionOrder, saveMissionOrder, onMissionOrderChange, resetMissionOrderCache,
} from '../missionOrder';
import { ACTIVE_ORDER_KEY, LEGACY_MISSION_ORDER_KEY } from '../storageKeys';

const k = missionKey;

describe('missionOrder', () => {
  beforeEach(() => {
    localStorage.clear();
    resetMissionOrderCache();
  });

  it('keys round-trip, even with odd characters', () => {
    expect(parseMissionKey(k('srv:1|x', 'abc'))).toEqual({ serverId: 'srv:1|x', sessionId: 'abc' });
    expect(parseMissionKey('junk')).toBeNull();
  });

  it('keeps saved places, new ones join at the end; duplicates and junk go', () => {
    const saved = [k('a', '2'), k('a', '1'), k('a', '2'), 'junk'];
    expect(joinOrder(saved, [k('a', '3'), k('a', '1')])).toEqual([k('a', '2'), k('a', '1'), k('a', '3')]);
  });

  it('prune: what is there but not active loses its place, what we cannot see keeps it', () => {
    const order = [k('offline', 'x'), k('a', 'old'), k('a', '1')];
    const pruned = pruneOrder(order, new Set([k('a', '1')]), new Set([k('a', '1'), k('a', 'old')]));
    expect(pruned).toEqual([k('offline', 'x'), k('a', '1')]);
    expect(joinOrder(pruned, [k('a', 'old'), k('a', '1')])).toEqual([k('offline', 'x'), k('a', '1'), k('a', 'old')]);
  });

  it('prune: does not grow for ever, and never drops an active one', () => {
    const gone = Array.from({ length: ORDER_MAX + 50 }, (_, i) => k('a', `gone${i}`));
    const pruned = pruneOrder([k('a', '1'), ...gone], new Set([k('a', '1')]), new Set([k('a', '1')]));
    expect(pruned).toHaveLength(ORDER_MAX);
    expect(pruned[0]).toBe(k('a', '1'));
    expect(pruned[pruned.length - 1]).toBe(gone[gone.length - 1]);
  });

  it('starts from the order of all sessions of older versions, and leaves that alone', () => {
    const old = JSON.stringify([k('a', '3'), k('a', '1'), k('a', '2')]);
    localStorage.setItem(LEGACY_MISSION_ORDER_KEY, old);
    const order = pruneOrder(joinOrder(loadMissionOrder(), [k('a', '1'), k('a', '3')]), new Set([k('a', '1'), k('a', '3')]), new Set([k('a', '1'), k('a', '2'), k('a', '3')]));
    expect(order).toEqual([k('a', '3'), k('a', '1')]);
    saveMissionOrder(order);
    expect(localStorage.getItem(LEGACY_MISSION_ORDER_KEY)).toBe(old);
    resetMissionOrderCache();
    expect(loadMissionOrder()).toEqual(order);
  });

  it('moves up / down one visible step, skipping hidden keys', () => {
    const order = [k('a', '1'), k('b', 'hidden'), k('a', '2')];
    const visible = new Set([k('a', '1'), k('a', '2')]);
    expect(moveInOrder(order, k('a', '2'), -1, visible)).toEqual([k('a', '2'), k('b', 'hidden'), k('a', '1')]);
    expect(moveInOrder(order, k('a', '1'), -1, visible)).toBe(order);
    expect(moveInOrder(order, k('a', '2'), 1, visible)).toBe(order);
    expect(moveInOrder(order, k('a', '1'), 1)).toEqual([k('b', 'hidden'), k('a', '1'), k('a', '2')]);
  });

  it('persists to localStorage and notifies subscribers', () => {
    const cb = vi.fn();
    const off = onMissionOrderChange(cb);
    saveMissionOrder([k('a', '1')]);
    expect(cb).toHaveBeenCalledTimes(1);
    saveMissionOrder([k('a', '1')]); // unchanged: no write, no event
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    resetMissionOrderCache();
    expect(loadMissionOrder()).toEqual([k('a', '1')]);
  });

  it('survives corrupt or blocked storage', () => {
    localStorage.setItem(ACTIVE_ORDER_KEY, '{not json');
    expect(loadMissionOrder()).toEqual([]);
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(() => saveMissionOrder([k('a', '1')])).not.toThrow();
    expect(loadMissionOrder()).toEqual([k('a', '1')]);
    spy.mockRestore();
  });
});
