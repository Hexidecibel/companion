import { describe, it, expect } from 'vitest';
import { horizontalSwipe } from '../headerSwipe';

describe('horizontalSwipe', () => {
  const s = { x: 200, y: 50, t: 0 };
  it('detects left and right swipes', () => {
    expect(horizontalSwipe(s, { x: 100, y: 60, t: 200 })).toBe('left');
    expect(horizontalSwipe(s, { x: 300, y: 40, t: 200 })).toBe('right');
  });
  it('ignores short, slow and diagonal moves', () => {
    expect(horizontalSwipe(s, { x: 170, y: 50, t: 100 })).toBeNull();
    expect(horizontalSwipe(s, { x: 50, y: 50, t: 2000 })).toBeNull();
    expect(horizontalSwipe(s, { x: 100, y: 120, t: 200 })).toBeNull();
  });
});
