import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HeaderOverflowMenu, placeMenu } from '../HeaderOverflowMenu';

const vp = { width: 360, height: 780 };
const menu = { width: 180, height: 200 };

describe('placeMenu', () => {
  it('right-aligns under the trigger when there is room', () => {
    const p = placeMenu({ top: 90, bottom: 130, left: 290, right: 350 }, menu, vp);
    expect(p).toEqual({ top: 134, left: 170 });
  });

  it('never runs off the right edge', () => {
    const p = placeMenu({ top: 90, bottom: 130, left: 340, right: 400 }, menu, vp);
    expect(p.left + menu.width).toBeLessThanOrEqual(vp.width - 8);
  });

  it('never runs off the left edge', () => {
    const p = placeMenu({ top: 90, bottom: 130, left: 0, right: 60 }, menu, vp);
    expect(p.left).toBe(8);
  });

  it('opens upward when the keyboard leaves no room below', () => {
    // Visual viewport shrunk to 400px by the keyboard; trigger near its bottom.
    const p = placeMenu({ top: 340, bottom: 380, left: 290, right: 350 }, menu, { width: 360, height: 400 });
    expect(p.top).toBe(340 - 4 - menu.height);
    expect(p.maxHeight).toBeUndefined();
  });

  it('caps the height (scrolls) when it fits neither way', () => {
    const p = placeMenu({ top: 100, bottom: 140, left: 290, right: 350 }, { width: 180, height: 500 }, { width: 360, height: 400 });
    expect(p.top).toBe(144);
    expect(p.maxHeight).toBe(400 - 8 - 144);
  });

  it('respects a scrolled visual viewport offset', () => {
    const p = placeMenu({ top: 120, bottom: 160, left: 290, right: 350 }, menu, { width: 360, height: 300, top: 100 });
    // Below: 400 - 8 - 164 = 228 >= 200.
    expect(p.top).toBe(164);
  });
});

describe('HeaderOverflowMenu', () => {
  it('opens the labeled menu, runs the item and closes', () => {
    const onSkills = vi.fn();
    render(<HeaderOverflowMenu label="Tools" items={[{ label: 'Skills', onClick: onSkills }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    const menuEl = screen.getByRole('menu');
    expect(menuEl.style.visibility).not.toBe('hidden');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Skills' }));
    expect(onSkills).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
