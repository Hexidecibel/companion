import { useState, useEffect, useCallback, useRef } from 'react';
import { TaskItem } from '../types';
import { connectionManager } from '../services/ConnectionManager';
import { isPageVisible, onPageVisible } from '../utils/pageVisibility';

/**
 * Fallback refresh. Tasks change through the session's conversation, so a
 * conversation_update / status_change for this session (and a reconnect)
 * refetches within EVENT_REFETCH_DELAY; the interval only backs that up.
 * Skipped while the page is hidden; showing the page refetches. (Was 5 s.)
 */
export const POLL_INTERVAL = 30000;
/** Coalesces a burst of conversation events into one get_tasks. */
export const EVENT_REFETCH_DELAY = 1000;
/** Broadcasts that may mean this session's task list changed. */
const TASK_EVENTS = new Set(['conversation_update', 'status_change', 'other_session_activity']);

interface UseTasksReturn {
  tasks: TaskItem[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

export function useTasks(
  serverId: string | null,
  sessionId: string | null,
): UseTasksReturn {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const fetchTasks = useCallback(async () => {
    if (!serverId || !sessionId) {
      setTasks([]);
      return;
    }

    const conn = connectionManager.getConnection(serverId);
    if (!conn || !conn.isConnected()) return;

    try {
      const response = await conn.sendRequest('get_tasks', { sessionId });
      if (!mountedRef.current) return;
      if (response.success && response.payload) {
        const payload = response.payload as { tasks: TaskItem[]; sessionId: string };
        setTasks(payload.tasks);
        setError(null);
      } else if (!response.success) {
        setError(response.error || 'Failed to load tasks');
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load tasks');
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [serverId, sessionId]);

  useEffect(() => {
    mountedRef.current = true;

    if (!serverId || !sessionId) {
      setTasks([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    fetchTasks();

    const timer = setInterval(() => {
      if (isPageVisible()) void fetchTasks();
    }, POLL_INTERVAL);
    const unsubVisible = onPageVisible(() => void fetchTasks());

    let eventTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleFetch = () => {
      if (eventTimer || !isPageVisible()) return;
      eventTimer = setTimeout(() => {
        eventTimer = null;
        if (mountedRef.current) void fetchTasks();
      }, EVENT_REFETCH_DELAY);
    };
    const conn = connectionManager.getConnection(serverId);
    const unsubMessage = conn?.onMessage?.((msg) => {
      if (!TASK_EVENTS.has(msg.type)) return;
      const sid = msg.sessionId ?? (msg.payload as { sessionId?: string } | undefined)?.sessionId;
      if (sid === sessionId) scheduleFetch();
    });
    const unsubReconnect = conn?.onReconnect?.(() => scheduleFetch());

    return () => {
      mountedRef.current = false;
      clearInterval(timer);
      if (eventTimer) clearTimeout(eventTimer);
      unsubVisible();
      unsubMessage?.();
      unsubReconnect?.();
    };
  }, [serverId, sessionId, fetchTasks]);

  return { tasks, loading, error, refresh: fetchTasks };
}
