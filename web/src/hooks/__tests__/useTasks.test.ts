import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

type Msg = { type: string; sessionId?: string; payload?: unknown };
const messageHandlers = new Set<(m: Msg) => void>();
const reconnectHandlers = new Set<() => void>();
const conn = {
  isConnected: () => true,
  onMessage: (h: (m: Msg) => void) => { messageHandlers.add(h); return () => messageHandlers.delete(h); },
  onReconnect: (h: () => void) => { reconnectHandlers.add(h); return () => reconnectHandlers.delete(h); },
  sendRequest: vi.fn(() => Promise.resolve({ success: true, payload: { tasks: [], sessionId: 's1' } })),
};
vi.mock('../../services/ConnectionManager', () => ({
  connectionManager: { getConnection: () => conn },
}));

import { useTasks, POLL_INTERVAL, EVENT_REFETCH_DELAY } from '../useTasks';

const emit = (m: Msg) => act(() => messageHandlers.forEach((h) => h(m)));

describe('useTasks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    conn.sendRequest.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('refetches shortly after this session changes, coalescing bursts, ignoring other sessions', async () => {
    renderHook(() => useTasks('srv', 's1'));
    expect(conn.sendRequest).toHaveBeenCalledTimes(1);
    emit({ type: 'conversation_update', sessionId: 's1' });
    emit({ type: 'conversation_update', sessionId: 's1' });
    emit({ type: 'status_change', sessionId: 's2' });
    emit({ type: 'other_session_activity', payload: { sessionId: 's3' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(EVENT_REFETCH_DELAY + 10); });
    expect(conn.sendRequest).toHaveBeenCalledTimes(2);
    emit({ type: 'other_session_activity', payload: { sessionId: 's1' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(EVENT_REFETCH_DELAY + 10); });
    expect(conn.sendRequest).toHaveBeenCalledTimes(3);
  });

  it('falls back to a slow interval and skips it while hidden', async () => {
    const vis = vi.spyOn(document, 'visibilityState', 'get');
    try {
      renderHook(() => useTasks('srv', 's1'));
      await act(async () => { await vi.advanceTimersByTimeAsync(POLL_INTERVAL); });
      expect(conn.sendRequest).toHaveBeenCalledTimes(2);
      vis.mockReturnValue('hidden');
      await act(async () => { await vi.advanceTimersByTimeAsync(POLL_INTERVAL * 3); });
      expect(conn.sendRequest).toHaveBeenCalledTimes(2);
      vis.mockReturnValue('visible');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(conn.sendRequest).toHaveBeenCalledTimes(3);
    } finally {
      vis.mockRestore();
    }
  });

  it('refetches after a reconnect', async () => {
    renderHook(() => useTasks('srv', 's1'));
    act(() => reconnectHandlers.forEach((h) => h()));
    await act(async () => { await vi.advanceTimersByTimeAsync(EVENT_REFETCH_DELAY + 10); });
    expect(conn.sendRequest).toHaveBeenCalledTimes(2);
  });
});
