/** A touch point with a timestamp (ms). */
export interface SwipePoint {
  x: number;
  y: number;
  t: number;
}

export const SWIPE_MIN_PX = 60;
export const SWIPE_MAX_MS = 700;

/**
 * Horizontal swipe direction, or null: far enough, fast enough, and clearly
 * more sideways than vertical (so it never fights scrolling).
 */
export function horizontalSwipe(start: SwipePoint, end: SwipePoint): 'left' | 'right' | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (end.t - start.t > SWIPE_MAX_MS) return null;
  if (Math.abs(dx) < SWIPE_MIN_PX) return null;
  if (Math.abs(dx) < 2 * Math.abs(dy)) return null;
  return dx < 0 ? 'left' : 'right';
}
