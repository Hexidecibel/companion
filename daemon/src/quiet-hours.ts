/** "22:00".."08:00" style window (overnight allowed). */
export function inQuietHours(
  q: { enabled: boolean; start: string; end: string } | null | undefined,
  date: Date
): boolean {
  if (!q || !q.enabled) return false;
  const parse = (s: string) => {
    const [h, m] = String(s || '')
      .split(':')
      .map(Number);
    return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : NaN;
  };
  const start = parse(q.start);
  const end = parse(q.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return false;
  const cur = date.getHours() * 60 + date.getMinutes();
  return start > end ? cur >= start || cur < end : cur >= start && cur < end;
}
