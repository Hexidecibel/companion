/**
 * Most-recently-used session list (Ctrl+Tab switcher, mobile recent sheet).
 * Most recent first, deduped, capped. Entries for sessions that are gone are
 * not deleted, only filtered out when listing, so they come back if the
 * session reappears.
 */

export interface MruEntry {
  serverId: string;
  sessionId: string;
}

export const MRU_CAP = 20;

export function sameSession(a: MruEntry | null | undefined, b: MruEntry | null | undefined): boolean {
  return !!a && !!b && a.serverId === b.serverId && a.sessionId === b.sessionId;
}

/** Move (or add) `entry` to the front. Returns the same array when it is already first. */
export function pushMru(list: readonly MruEntry[], entry: MruEntry, cap: number = MRU_CAP): MruEntry[] {
  if (sameSession(list[0], entry)) return list as MruEntry[];
  const rest = list.filter((e) => !sameSession(e, entry));
  return [{ serverId: entry.serverId, sessionId: entry.sessionId }, ...rest].slice(0, cap);
}

/** Entries whose session is live right now (order kept). */
export function pruneMru(list: readonly MruEntry[], isLive: (e: MruEntry) => boolean): MruEntry[] {
  return list.filter(isLive);
}

/**
 * The switcher list: the current session first, then the live MRU entries,
 * then every other live session (in `allLive` order) so the list is useful
 * before there is any history.
 */
export function switcherOrder(
  mru: readonly MruEntry[],
  current: MruEntry | null,
  allLive: readonly MruEntry[],
): MruEntry[] {
  const isLive = (e: MruEntry) => allLive.some((l) => sameSession(l, e));
  const out: MruEntry[] = [];
  const add = (e: MruEntry) => {
    if (!out.some((o) => sameSession(o, e))) out.push(e);
  };
  if (current) add(current);
  for (const e of pruneMru(mru, isLive)) add(e);
  for (const e of allLive) add(e);
  return out;
}

/** The previous session (quick Ctrl+Tab / header swipe target), or null. */
export function previousSession(
  mru: readonly MruEntry[],
  current: MruEntry | null,
  allLive: readonly MruEntry[],
): MruEntry | null {
  const isLive = (e: MruEntry) => allLive.some((l) => sameSession(l, e));
  return pruneMru(mru, isLive).find((e) => !sameSession(e, current)) ?? null;
}

/** Wrap-around index step. */
export function stepIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((index + delta) % length) + length) % length;
}

export function parseMru(json: string | null): MruEntry[] {
  if (!json) return [];
  try {
    const data: unknown = JSON.parse(json);
    if (!Array.isArray(data)) return [];
    return data
      .filter((e): e is MruEntry =>
        !!e && typeof e === 'object'
        && typeof (e as MruEntry).serverId === 'string'
        && typeof (e as MruEntry).sessionId === 'string')
      .map((e) => ({ serverId: e.serverId, sessionId: e.sessionId }))
      .slice(0, MRU_CAP);
  } catch {
    return [];
  }
}
