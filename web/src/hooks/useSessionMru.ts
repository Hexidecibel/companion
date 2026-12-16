import { useEffect, useState } from 'react';
import type { ActiveSession } from '../types';
import { pushMru, type MruEntry } from '../utils/sessionMru';
import { loadSessionMru, saveSessionMru } from '../services/sessionMruStore';

/**
 * Most-recently-viewed sessions, most recent first, persisted per device.
 * Fed by the active session: every path that changes it counts.
 */
export function useSessionMru(activeSession: ActiveSession | null): MruEntry[] {
  const [mru, setMru] = useState<MruEntry[]>(loadSessionMru);
  const serverId = activeSession?.serverId;
  const sessionId = activeSession?.sessionId;

  useEffect(() => {
    if (!serverId || !sessionId) return;
    setMru((prev) => {
      const next = pushMru(prev, { serverId, sessionId });
      if (next !== prev) saveSessionMru(next);
      return next;
    });
  }, [serverId, sessionId]);

  return mru;
}
