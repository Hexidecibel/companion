/**
 * Which sessions are "Active" (the few the user hops between) and which are
 * "Others". The phone overview, the switch sheet, header swipes, the desktop
 * sidebar and the jump keys all go by isActiveSession. Pure.
 */
import type { SessionSummary } from '../types';
import { missionState } from './missionState';

/** A session with activity in this time is Active. */
export const ACTIVE_WINDOW_MS = 4 * 60 * 60 * 1000;

export interface ActiveFacts {
  session: SessionSummary;
  /** It did something since this device last looked at it. */
  unseen: boolean;
  pinned: boolean;
  /** "Done with this" still holds (services/markedDone: nothing new since). */
  done: boolean;
  /** When it was last used here, by this device's clock (services/activeStore). */
  usedAt?: number;
}

export function isActiveSession(
  { session, unseen, pinned, done, usedAt }: ActiveFacts,
  now: number,
  /** The server's clock (serverClock), which lastActivity comes from. */
  serverNow: number = now,
): boolean {
  if (pinned) return true;
  // Closed (no longer in tmux): nothing runs there.
  if (session.inactive) return false;
  if (session.status === 'working') return true;
  if (done) return false;
  const state = missionState(session, unseen);
  if (state === 'needs_you' || state === 'done') return true;
  if (state === 'error' && unseen) return true;
  if (session.lastActivity > 0 && serverNow - session.lastActivity < ACTIVE_WINDOW_MS) return true;
  return usedAt !== undefined && now - usedAt < ACTIVE_WINDOW_MS;
}

/**
 * Best guess of a server's clock: activity in the future means it runs ahead of
 * this device. (Behind cannot be seen from one answer; activity that happens
 * while the app watches is stamped with the device's clock instead.)
 */
export function serverClock(sessions: readonly SessionSummary[], now: number): number {
  return sessions.reduce((max, s) => Math.max(max, s.lastActivity), now);
}

/**
 * The next (+1) or previous (-1) Active session, going round at the ends.
 * From a session that is not Active: the first or the last one. Null when there
 * is nowhere to go.
 */
export function stepActive<T extends { key: string }>(active: readonly T[], current: string | null, dir: 1 | -1): T | null {
  if (active.length < 2) return null;
  const at = active.findIndex((e) => e.key === current);
  if (at < 0) return dir === 1 ? active[0] : active[active.length - 1];
  return active[(at + dir + active.length) % active.length];
}
