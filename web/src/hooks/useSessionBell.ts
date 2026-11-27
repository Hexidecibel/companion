import { useState, useEffect, useCallback, useMemo } from 'react';
import { connectionManager } from '../services/ConnectionManager';

/**
 * Per-session push bell (mirrors daemon SessionBell in daemon/src/types.ts).
 * off: no notifications. on: push whenever the session needs you.
 * auto (default): push only while armed, i.e. for a while after you typed into it.
 */
export type SessionBellMode = 'off' | 'on' | 'auto';
export interface SessionBell {
  mode: SessionBellMode;
  armedUntil?: number;
}

/** Payload of session_bell_changed / session_bell_set. */
export interface SessionBellChange extends SessionBell {
  sessionId: string;
}

export type BellMap = Map<string, SessionBell>;

export function bellFor(bells: BellMap, sessionId: string): SessionBell {
  return bells.get(sessionId) ?? { mode: 'auto' };
}

export function isBellArmed(bell: SessionBell, now: number = Date.now()): boolean {
  return bell.mode === 'auto' && !!bell.armedUntil && bell.armedUntil > now;
}

/** What the row icon shows: on, armed (auto + armed), off, or nothing (auto, idle). */
export function bellIndicator(bell: SessionBell, now: number = Date.now()): 'on' | 'armed' | 'off' | null {
  if (bell.mode === 'off') return 'off';
  if (bell.mode === 'on') return 'on';
  return isBellArmed(bell, now) ? 'armed' : null;
}

export function applyBellChange(bells: BellMap, change: SessionBellChange): BellMap {
  const next = new Map(bells);
  const bell: SessionBell = { mode: change.mode };
  if (change.armedUntil) bell.armedUntil = change.armedUntil;
  if (bell.mode === 'auto' && !bell.armedUntil) next.delete(change.sessionId);
  else next.set(change.sessionId, bell);
  return next;
}

/** Legacy session_mute_changed: muted = off, unmuted = auto (keeps a running arm window). */
export function applyMuteChange(bells: BellMap, sessionId: string, muted: boolean): BellMap {
  const cur = bells.get(sessionId);
  if (muted) return applyBellChange(bells, { sessionId, mode: 'off', armedUntil: cur?.armedUntil });
  if (cur?.mode !== 'off') return bells;
  return applyBellChange(bells, { sessionId, mode: 'auto', armedUntil: cur.armedUntil });
}

interface UseSessionBellReturn {
  bells: BellMap;
  bellFor: (sessionId: string) => SessionBell;
  setBell: (sessionId: string, mode: SessionBellMode) => Promise<void>;
  /** Sessions whose bell is off (the old "muted" set). */
  mutedSessions: Set<string>;
  isMuted: (sessionId: string) => boolean;
  /** off <-> auto (keyboard shortcut / old toggles). */
  toggleMute: (sessionId: string) => Promise<void>;
}

export function useSessionBell(serverId: string | null): UseSessionBellReturn {
  const [bells, setBells] = useState<BellMap>(new Map());
  // Older daemons only know the mute protocol.
  const [legacy, setLegacy] = useState(false);

  useEffect(() => {
    if (!serverId) return;
    const conn = connectionManager.getConnection(serverId);
    if (!conn || !conn.isConnected()) return;
    let cancelled = false;

    conn
      .sendRequest('get_session_bells')
      .then(async (response) => {
        if (cancelled) return;
        if (response.success && response.payload) {
          const payload = response.payload as { bells?: Record<string, SessionBell> };
          setLegacy(false);
          setBells(new Map(Object.entries(payload.bells ?? {})));
          return;
        }
        const old = await conn.sendRequest('get_muted_sessions');
        if (cancelled || !old.success || !old.payload) return;
        const ids = (old.payload as { sessionIds?: string[] }).sessionIds ?? [];
        setLegacy(true);
        setBells(new Map(ids.map((id) => [id, { mode: 'off' as const }])));
      })
      .catch(() => {});

    const unsubscribe = conn.onMessage((msg) => {
      if (msg.type === 'session_bell_changed' && msg.payload) {
        const change = msg.payload as SessionBellChange;
        if (change.sessionId && change.mode) setBells((prev) => applyBellChange(prev, change));
      } else if (msg.type === 'session_mute_changed' && msg.payload) {
        const p = msg.payload as { sessionId: string; muted: boolean };
        if (p.sessionId) setBells((prev) => applyMuteChange(prev, p.sessionId, p.muted));
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [serverId]);

  const getBell = useCallback((sessionId: string) => bellFor(bells, sessionId), [bells]);

  const setBell = useCallback(
    async (sessionId: string, mode: SessionBellMode) => {
      if (!serverId) return;
      const conn = connectionManager.getConnection(serverId);
      if (!conn || !conn.isConnected()) return;
      const before = bells.get(sessionId);
      setBells((prev) => applyBellChange(prev, { sessionId, mode, armedUntil: before?.armedUntil }));
      try {
        const response = legacy
          ? await conn.sendRequest('set_session_muted', { sessionId, muted: mode === 'off' })
          : await conn.sendRequest('set_session_bell', { sessionId, mode });
        if (!response.success) throw new Error(response.error || 'failed');
        if (!legacy && response.payload) {
          setBells((prev) => applyBellChange(prev, response.payload as SessionBellChange));
        }
      } catch {
        setBells((prev) =>
          applyBellChange(prev, { sessionId, mode: before?.mode ?? 'auto', armedUntil: before?.armedUntil }),
        );
      }
    },
    [serverId, bells, legacy],
  );

  const mutedSessions = useMemo(
    () => new Set(Array.from(bells.entries()).filter(([, b]) => b.mode === 'off').map(([id]) => id)),
    [bells],
  );
  const isMuted = useCallback((sessionId: string) => mutedSessions.has(sessionId), [mutedSessions]);
  const toggleMute = useCallback(
    (sessionId: string) => setBell(sessionId, mutedSessions.has(sessionId) ? 'auto' : 'off'),
    [setBell, mutedSessions],
  );

  return { bells, bellFor: getBell, setBell, mutedSessions, isMuted, toggleMute };
}
