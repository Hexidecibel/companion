/**
 * "New look every day". The theme changes at the first opening of a local day
 * and at no other moment. Only decisions here, no React: components/themes/
 * ThemeStudioHost.tsx acts on them.
 */
import { DAILY_THEME_KEY, LAST_SEEN_KEY } from '../services/storageKeys';
import { syncToStore } from '../services/persistentStorage';
import { endlessTheme } from './endless';
import { PRESETS } from './presets';
import type { ThemeSpec } from './spec';
import { random } from './texture';

export interface DailyState {
  on: boolean;
  from: 'all' | 'kept';
  /** Local day of the last change (or of switching it on), YYYY-MM-DD. */
  day: string;
  /** Makes this device's row of days its own. */
  salt: number;
}

/** Away for less than this is the same visit: a glance at another app, a reload, an update. */
export const NEW_VISIT_MS = 30 * 60_000;

/** The day on this device's calendar, in its time zone right now. */
export function localDay(d: Date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function loadDaily(): DailyState {
  try {
    const s = JSON.parse(localStorage.getItem(DAILY_THEME_KEY) ?? 'null') as Partial<DailyState> | null;
    if (s && typeof s === 'object') {
      return {
        on: s.on === true, from: s.from === 'kept' ? 'kept' : 'all',
        day: typeof s.day === 'string' && /^\d{4}-\d\d-\d\d$/.test(s.day) ? s.day : localDay(),
        salt: Number.isInteger(s.salt) ? s.salt! >>> 0 : 1,
      };
    }
  } catch {
    // damaged: off
  }
  return { on: false, from: 'all', day: localDay(), salt: 1 };
}

export function saveDaily(s: DailyState): void {
  const text = JSON.stringify(s);
  try {
    localStorage.setItem(DAILY_THEME_KEY, text);
  } catch {
    // blocked: it stays as it was
  }
  syncToStore(DAILY_THEME_KEY, text);
}

/** Switching it on never changes today's theme: the first new look comes tomorrow. */
export function setDailyOn(on: boolean): DailyState {
  const next = { ...loadDaily(), on, day: localDay(), salt: Math.floor(Math.random() * 0xffffffff) };
  saveDaily(next);
  if (on) markSeen();
  return next;
}

/** Remembers that the app is in use now (called while it is, and when it is left). */
export function markSeen(now: number = Date.now()): void {
  try {
    localStorage.setItem(LAST_SEEN_KEY, String(now));
  } catch {
    // ignore
  }
}

export function isNewVisit(now: number = Date.now()): boolean {
  const seen = Number(localStorage.getItem(LAST_SEEN_KEY) ?? NaN);
  // Never seen, or a clock that was set back: no visit to protect.
  return !Number.isFinite(seen) || seen > now + 60_000 || now - seen >= NEW_VISIT_MS;
}

const dayNumber = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86_400_000;

/**
 * change: a later day than the last change. wait: the same day, or the day
 * before (flying west). reset: the last change lies further in the future, so
 * the clock was wrong then; start counting from today.
 */
export function dailyDue(lastDay: string, today: string): 'change' | 'wait' | 'reset' {
  const gap = dayNumber(today) - dayNumber(lastDay);
  return gap > 0 ? 'change' : gap < -1 ? 'reset' : 'wait';
}

/** The look of a day: one in five from the hand-made themes, the rest endless; or one of the kept ones. Never the current one. */
export function dailyTheme(state: DailyState, day: string, kept: readonly ThemeSpec[], currentId: string): ThemeSpec {
  const rnd = random((dayNumber(day) * 2654435761 + state.salt) >>> 0);
  const others = (list: readonly ThemeSpec[]) => list.filter((s) => s.id !== currentId);
  const mine = state.from === 'kept' ? others(kept) : [];
  if (mine.length) return mine[Math.floor(rnd() * mine.length)];
  if (rnd() < 0.2) {
    const list = others(PRESETS);
    return list[Math.floor(rnd() * list.length)];
  }
  return endlessTheme(Math.floor(rnd() * 0xffffffff)).spec;
}
