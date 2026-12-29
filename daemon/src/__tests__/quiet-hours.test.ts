import { inQuietHours } from '../quiet-hours';

it('quiet hours, overnight included', () => {
  const at = (h: number, m = 0) => new Date(2026, 9, 3, h, m);
  const q = { enabled: true, start: '22:00', end: '07:30' };
  expect(inQuietHours(q, at(23))).toBe(true);
  expect(inQuietHours(q, at(7, 0))).toBe(true);
  expect(inQuietHours(q, at(8))).toBe(false);
  expect(inQuietHours({ ...q, enabled: false }, at(23))).toBe(false);
  expect(inQuietHours(null, at(23))).toBe(false);
});
