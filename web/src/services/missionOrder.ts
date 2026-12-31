/**
 * Order of the Active list, saved per device. Rows keep their place: a session
 * that becomes active joins at the end, one that leaves drops out, and the user
 * moves a row with "Move up / down". Nothing reorders on its own, so a row
 * never jumps under the user's finger. The first time, it starts from the order
 * all sessions had before there was an Active list.
 */
import { syncToStore } from './persistentStorage';
import { ACTIVE_ORDER_KEY, LEGACY_MISSION_ORDER_KEY } from './storageKeys';

/** Stable key for a session on a server (JSON, so ids may hold any character). */
export function missionKey(serverId: string, sessionId: string): string {
  return JSON.stringify([serverId, sessionId]);
}

export function parseMissionKey(key: string): { serverId: string; sessionId: string } | null {
  try {
    const v = JSON.parse(key);
    if (Array.isArray(v) && typeof v[0] === 'string' && typeof v[1] === 'string') {
      return { serverId: v[0], sessionId: v[1] };
    }
  } catch {
    // not a mission key
  }
  return null;
}

/** Saved keys kept at most (sessions that are gone for good fall off the front). */
export const ORDER_MAX = 300;

/**
 * Saved order + the sessions that are active now (in the order a batch of new
 * ones should join). Saved keys stay where they are; new ones go at the end,
 * so nothing above them moves. Keys that are not active stay in the list for
 * the moment (they are not shown); pruneOrder takes them out.
 */
export function joinOrder(saved: string[], active: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (k: string) => {
    if (seen.has(k)) return;
    seen.add(k);
    out.push(k);
  };
  for (const k of saved) if (parseMissionKey(k)) add(k);
  active.forEach(add);
  return out;
}

/**
 * Take out sessions that are there but not active any more: when they come
 * back they join at the end. Keys of sessions we do not see right now (server
 * offline, still loading, gone) keep their slot.
 */
export function pruneOrder(order: string[], active: Set<string>, live: Set<string>): string[] {
  const kept = order.filter((k) => active.has(k) || !live.has(k));
  const extra = kept.length - ORDER_MAX;
  if (extra <= 0) return kept;
  let dropped = 0;
  return kept.filter((k) => active.has(k) || dropped++ >= extra);
}

/**
 * Move a key one step up (-1) or down (1) past the next VISIBLE key (keys of
 * offline servers in between are skipped over). Returns the same array when
 * it cannot move.
 */
export function moveInOrder(order: string[], key: string, dir: -1 | 1, visible?: Set<string>): string[] {
  const from = order.indexOf(key);
  if (from < 0) return order;
  let to = from + dir;
  while (to >= 0 && to < order.length && visible && !visible.has(order[to])) to += dir;
  if (to < 0 || to >= order.length) return order;
  const next = [...order];
  next[from] = order[to];
  next[to] = key;
  return next;
}

// --- Store (localStorage + subscribers) ---

let cache: string[] | null = null;
const listeners = new Set<() => void>();

export function loadMissionOrder(): string[] {
  if (cache) return cache;
  let parsed: string[] = [];
  try {
    const raw = localStorage.getItem(ACTIVE_ORDER_KEY) ?? localStorage.getItem(LEGACY_MISSION_ORDER_KEY);
    const v = raw ? JSON.parse(raw) : [];
    if (Array.isArray(v)) parsed = v.filter((x): x is string => typeof x === 'string');
  } catch {
    parsed = [];
  }
  cache = parsed;
  return cache;
}

export function saveMissionOrder(order: string[]): void {
  const prev = loadMissionOrder();
  if (prev.length === order.length && prev.every((k, i) => k === order[i])) return;
  cache = order;
  try {
    const json = JSON.stringify(order);
    localStorage.setItem(ACTIVE_ORDER_KEY, json);
    syncToStore(ACTIVE_ORDER_KEY, json);
  } catch {
    // storage full / blocked: the order still holds for this run
  }
  for (const l of listeners) l();
}

export function onMissionOrderChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Tests: forget the in-memory copy. */
export function resetMissionOrderCache(): void {
  cache = null;
}
