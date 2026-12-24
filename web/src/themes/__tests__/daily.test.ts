import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dailyDue, dailyTheme, isNewVisit, loadDaily, localDay, markSeen, NEW_VISIT_MS, setDailyOn, type DailyState } from '../daily';
import { endlessTheme } from '../endless';

const tz = process.env.TZ;
beforeEach(() => localStorage.clear());
afterEach(() => { process.env.TZ = tz; });

describe('new look every day', () => {
  it('is off by default and does not change the theme on the day it is switched on', () => {
    expect(loadDaily().on).toBe(false);
    setDailyOn(true);
    expect(loadDaily().on).toBe(true);
    expect(dailyDue(loadDaily().day, localDay())).toBe('wait');
  });

  it('is due once per later day, over months, years and summer time', () => {
    expect(dailyDue('2026-12-24', '2026-12-24')).toBe('wait');
    expect(dailyDue('2026-12-24', '2026-12-25')).toBe('change');
    expect(dailyDue('2026-12-31', '2027-01-01')).toBe('change');
    expect(dailyDue('2028-02-28', '2028-02-29')).toBe('change');
    expect(dailyDue('2026-03-28', '2026-03-29')).toBe('change');
    expect(dailyDue('2026-10-01', '2026-12-24')).toBe('change');
  });

  it('counts the days of the place where the device is', () => {
    const at = new Date('2026-12-24T23:30:00Z');
    process.env.TZ = 'UTC';
    expect(localDay(at)).toBe('2026-12-24');
    process.env.TZ = 'Asia/Tokyo';
    expect(localDay(at)).toBe('2026-12-25');
    process.env.TZ = 'America/Los_Angeles';
    expect(localDay(at)).toBe('2026-12-24');
  });

  it('flying west over midnight does not change it twice; a clock that was far ahead does not block it for weeks', () => {
    expect(dailyDue('2026-12-25', '2026-12-24')).toBe('wait');
    expect(dailyDue('2027-02-01', '2026-12-24')).toBe('reset');
  });

  it('only a real new visit counts', () => {
    const t = 1_800_000_000_000;
    expect(isNewVisit(t)).toBe(true);
    markSeen(t);
    expect(isNewVisit(t + 1000)).toBe(false);
    expect(isNewVisit(t + NEW_VISIT_MS - 1)).toBe(false);
    expect(isNewVisit(t + NEW_VISIT_MS)).toBe(true);
    expect(isNewVisit(t - 86_400_000)).toBe(true);
  });

  it('gives the same look for the same day, others on other days, from the kept ones if wanted, never the current one', () => {
    const s: DailyState = { on: true, from: 'all', day: '2026-12-24', salt: 7 };
    expect(dailyTheme(s, '2026-12-25', [], '')).toEqual(dailyTheme(s, '2026-12-25', [], ''));
    const ids = new Set(Array.from({ length: 28 }, (_, i) => dailyTheme(s, `2027-01-${String(i + 1).padStart(2, '0')}`, [], '').id));
    expect(ids.size).toBeGreaterThan(22);
    const kept = [1, 2].map((n) => ({ ...endlessTheme(n).spec, id: `c-${n}` }));
    for (let d = 10; d < 28; d++) expect(dailyTheme({ ...s, from: 'kept' }, `2027-01-${d}`, kept, 'c-1').id).toBe('c-2');
    // Only the current one kept: everything, rather than no change.
    expect(dailyTheme({ ...s, from: 'kept' }, '2027-01-02', [kept[0]], 'c-1').id).not.toBe('c-1');
  });
});
