/**
 * What this device remembers about Active: pinned sessions, and when an Active
 * one was last used here. "Used" = opened from Active, or it did something while
 * the app was watching. Reading a report from last night therefore does not make
 * the session drop out of Active, and a server whose clock is behind does not
 * lose the sessions it is working in.
 */
import type { SessionSummary } from '../types';
import { ACTIVE_WINDOW_MS } from './activeSessions';
import { markDone, unmarkDone } from './markedDone';
import { missionKey } from './missionOrder';
import { syncToStore } from './persistentStorage';
import { PINNED_SESSIONS_KEY, SESSIONS_USED_KEY } from './storageKeys';

const PINS_MAX = 200;
/** A stamp younger than this is not written again. */
const USED_STEP_MS = 5 * 60_000;

let pins: Set<string> | null = null;
let used: Record<string, number> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    const json = JSON.stringify(value);
    localStorage.setItem(key, json);
    syncToStore(key, json);
  } catch {
    // blocked / full: in-memory only
  }
  version++;
  for (const l of listeners) l();
}

function loadPins(): Set<string> {
  if (!pins) {
    const v = read(PINNED_SESSIONS_KEY);
    pins = new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  }
  return pins;
}

function loadUsed(): Record<string, number> {
  if (!used) {
    const v = read(SESSIONS_USED_KEY);
    used = v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number'))
      : {};
  }
  return used;
}

export const isPinned = (key: string): boolean => loadPins().has(key);
export const usedAt = (key: string): number | undefined => loadUsed()[key];

export function setPinned(serverId: string, sessionId: string, on: boolean): void {
  const key = missionKey(serverId, sessionId);
  // Pinning takes back an earlier "Done with this".
  if (on) unmarkDone(serverId, sessionId);
  if (loadPins().has(key) === on) return;
  const next = [...loadPins()].filter((k) => k !== key);
  if (on) next.push(key);
  pins = new Set(next.slice(-PINS_MAX));
  write(PINNED_SESSIONS_KEY, [...pins]);
}

export function markUsed(keys: readonly string[], now = Date.now()): void {
  const old = loadUsed();
  const due = keys.filter((k) => !(Math.abs(now - (old[k] ?? 0)) < USED_STEP_MS));
  if (due.length === 0) return;
  const next = Object.fromEntries(Object.entries(old).filter(([, at]) => now - at < ACTIVE_WINDOW_MS));
  for (const k of due) next[k] = now;
  used = next;
  write(SESSIONS_USED_KEY, next);
}

/** "Done with this": out of Active until something new happens in it. */
export function doneWith(serverId: string, session: SessionSummary, now = Date.now()): void {
  const key = missionKey(serverId, session.id);
  setPinned(serverId, session.id, false);
  if (key in loadUsed()) {
    const { [key]: _gone, ...rest } = loadUsed();
    used = rest;
    write(SESSIONS_USED_KEY, rest);
  }
  markDone(serverId, session, now);
}

export function onActiveStoreChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
/** Bumps on every change (for useSyncExternalStore). */
export const getActiveStoreVersion = (): number => version;

/** Tests: forget the in-memory copy. */
export function resetActiveStoreCache(): void {
  pins = null;
  used = null;
}
