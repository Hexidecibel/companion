import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useSessionMru } from '../useSessionMru';
import { SESSION_MRU_KEY } from '../../services/storageKeys';

describe('useSessionMru', () => {
  beforeEach(() => localStorage.clear());

  it('pushes the active session and persists the list', () => {
    const { result, rerender } = renderHook(({ s }) => useSessionMru(s), {
      initialProps: { s: { serverId: 'x', sessionId: 'a' } as { serverId: string; sessionId: string } | null },
    });
    expect(result.current).toEqual([{ serverId: 'x', sessionId: 'a' }]);
    rerender({ s: { serverId: 'x', sessionId: 'b' } });
    rerender({ s: null });
    expect(result.current.map((e) => e.sessionId)).toEqual(['b', 'a']);
    expect(JSON.parse(localStorage.getItem(SESSION_MRU_KEY)!)).toEqual(result.current);
  });

  it('loads the stored list', () => {
    localStorage.setItem(SESSION_MRU_KEY, JSON.stringify([{ serverId: 'x', sessionId: 'z' }]));
    const { result } = renderHook(() => useSessionMru(null));
    expect(result.current).toEqual([{ serverId: 'x', sessionId: 'z' }]);
  });
});
