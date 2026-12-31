import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ServerSummary, SessionSummary } from '../types';
import { isActiveSession, serverClock } from '../services/activeSessions';
import { getActiveStoreVersion, isPinned, markUsed, onActiveStoreChange, usedAt } from '../services/activeStore';
import { isUnseen, onLastViewedChange } from '../services/lastViewed';
import { getMarkedDoneVersion, isMarkedDone, onMarkedDoneChange, pruneMarkedDone } from '../services/markedDone';
import {
  joinOrder, loadMissionOrder, missionKey, moveInOrder, onMissionOrderChange, pruneOrder, saveMissionOrder,
} from '../services/missionOrder';
import { missionState, type MissionState } from '../services/missionState';
import type { SessionRef } from '../services/nextWaiting';
import { isPageVisible, onPageVisible } from '../utils/pageVisibility';

/** Relative times refresh, and old sessions leave, on this clock. */
const CLOCK_MS = 30_000;
/** Watching without a gap: an activity seen now happened now. */
const WATCHING_MS = 3 * CLOCK_MS;
/** On a wide screen the list is always there: rows leave when nobody touched anything for this long. */
const HANDS_OFF_MS = 60_000;
/** A session that leaves Active for less than this gets its old place back. */
const PRUNE_ORDER_MS = 5000;

export interface SessionEntry {
  /** missionKey(serverId, session.id) */
  key: string;
  serverId: string;
  session: SessionSummary;
  state: MissionState;
  unseen: boolean;
  pinned: boolean;
  /** In Others only because of "Done with this". */
  putAway: boolean;
}

export interface ActiveSessions {
  /** In their saved order. */
  active: SessionEntry[];
  /** Most recent activity first. */
  others: SessionEntry[];
  now: number;
  /** Move one step within Active. */
  move: (key: string, dir: 1 | -1) => void;
  /** The list is about to be looked at afresh: sessions that got too old may leave now. */
  settle: () => void;
}

let viewedVersion = 0;
const onViewed = (cb: () => void) => onLastViewedChange(() => { viewedVersion++; cb(); });
const getViewedVersion = () => viewedVersion;

/**
 * Active and Others across all servers. Called once (Dashboard) and handed to
 * every list, so that they always agree.
 *
 * A session that only gets too old does not leave while the user looks: it
 * stays until the list is opened again (`settle`) or, with `alwaysVisible`
 * (the desktop sidebar), until nobody touched anything for a minute.
 */
export function useActiveSessions(
  summaries: Map<string, ServerSummary>,
  open: SessionRef | null,
  { alwaysVisible = false }: { alwaysVisible?: boolean } = {},
): ActiveSessions {
  const viewed = useSyncExternalStore(onViewed, getViewedVersion, getViewedVersion);
  const marks = useSyncExternalStore(onMarkedDoneChange, getMarkedDoneVersion, getMarkedDoneVersion);
  const stored = useSyncExternalStore(onActiveStoreChange, getActiveStoreVersion, getActiveStoreVersion);
  const saved = useSyncExternalStore(onMissionOrderChange, loadMissionOrder, loadMissionOrder);
  const [clock, setClock] = useState(() => Date.now());
  const [settled, setSettled] = useState(0);
  const openKey = open ? missionKey(open.serverId, open.sessionId) : null;

  /** Active since the list was last opened. */
  const held = useRef<ReadonlySet<string>>(new Set());
  const openKeyRef = useRef(openKey);

  const placed = useMemo(() => {
    const now = Math.max(clock, Date.now());
    const active = new Map<string, SessionEntry>();
    const others: SessionEntry[] = [];
    const live = new Set<string>();
    for (const [serverId, summary] of summaries) {
      const serverNow = serverClock(summary.sessions, now);
      for (const session of summary.sessions) {
        const key = missionKey(serverId, session.id);
        if (live.has(key)) continue;
        live.add(key);
        const done = isMarkedDone(serverId, session);
        const unseen = !done && key !== openKey && isUnseen(serverId, session.id, session.lastActivity, now);
        const pinned = isPinned(key);
        const facts = { session, unseen, pinned, usedAt: usedAt(key) };
        const byRule = isActiveSession({ ...facts, done }, now, serverNow);
        const entry: SessionEntry = {
          key, serverId, session, unseen, pinned,
          state: missionState(session, unseen, done),
          putAway: !byRule && done && isActiveSession({ ...facts, done: false }, now, serverNow),
        };
        if (byRule || (held.current.has(key) && !done && !session.inactive)) active.set(key, entry);
        else others.push(entry);
      }
    }
    const byRecent = (a: SessionEntry, b: SessionEntry) => b.session.lastActivity - a.session.lastActivity;
    others.sort(byRecent);
    const joining = [...active.values()].sort(byRecent).map((e) => e.key);
    return { active, others, live, joining, now };
    // viewed, marks, stored: the stores are read above. settled: `held` was emptied.
  }, [summaries, openKey, clock, viewed, marks, stored, settled]);

  const order = useMemo(() => joinOrder(saved, placed.joining), [saved, placed]);
  const active = useMemo(
    () => order.map((k) => placed.active.get(k)).filter((e): e is SessionEntry => !!e),
    [order, placed],
  );

  // Before anything below empties it again.
  useLayoutEffect(() => { held.current = new Set(placed.active.keys()); }, [placed]);

  useEffect(() => {
    saveMissionOrder(order);
    const t = setTimeout(() => saveMissionOrder(pruneOrder(order, new Set(placed.active.keys()), placed.live)), PRUNE_ORDER_MS);
    return () => clearTimeout(t);
  }, [order, placed]);

  const settle = useCallback(() => {
    held.current = new Set([...held.current].filter((k) => k === openKeyRef.current));
    setSettled((n) => n + 1);
    setClock(Date.now());
  }, []);

  // Opening an Active session, and leaving it, counts as using it.
  useLayoutEffect(() => {
    const before = openKeyRef.current;
    openKeyRef.current = openKey;
    markUsed([before, openKey].filter((k): k is string => !!k && held.current.has(k)));
    if (!alwaysVisible && before !== openKey) settle();
  }, [openKey, alwaysVisible, settle]);

  // The clock, and what happens while we watch.
  const watch = useRef({ at: 0, seen: new Map<string, Map<string, number>>() });
  useEffect(() => {
    const now = Date.now();
    const w = watch.current;
    const watching = isPageVisible() && now - w.at < WATCHING_MS;
    const seen = new Map<string, Map<string, number>>();
    const happened: string[] = [];
    for (const [serverId, summary] of summaries) {
      const before = w.seen.get(serverId);
      seen.set(serverId, new Map(summary.sessions.map((s) => [s.id, s.lastActivity])));
      if (!watching || !before) continue;
      for (const s of summary.sessions) {
        // New sessions too: an empty chat has no activity yet.
        if (!s.inactive && (before.get(s.id) ?? -1) < s.lastActivity) happened.push(missionKey(serverId, s.id));
      }
    }
    watch.current = { at: now, seen };
    markUsed(happened, now);
    setClock(now);
  }, [summaries]);

  const lastTouch = useRef(Date.now());
  const lastTick = useRef(Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      if (!isPageVisible()) return;
      const now = Date.now();
      // After a gap (the device slept) the next answer may tell of old activity: not watched.
      if (now - lastTick.current < WATCHING_MS) watch.current.at = now;
      lastTick.current = now;
      if (alwaysVisible && now - lastTouch.current > HANDS_OFF_MS) settle();
      else setClock(now);
    }, CLOCK_MS);
    const offVisible = onPageVisible(settle);
    return () => { clearInterval(t); offVisible(); };
  }, [alwaysVisible, settle]);
  useEffect(() => {
    if (!alwaysVisible) return;
    const touched = () => { lastTouch.current = Date.now(); };
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, touched, { passive: true, capture: true });
    return () => { for (const e of events) window.removeEventListener(e, touched, { capture: true }); };
  }, [alwaysVisible]);

  // Marks of sessions that are gone (on servers we have a summary for) go.
  useEffect(() => { pruneMarkedDone(placed.live, new Set(summaries.keys())); }, [placed.live, summaries]);

  const move = useCallback((key: string, dir: 1 | -1) => {
    saveMissionOrder(moveInOrder(order, key, dir, new Set(placed.active.keys())));
  }, [order, placed]);

  return useMemo(
    () => ({ active, others: placed.others, now: placed.now, move, settle }),
    [active, placed, move, settle],
  );
}
