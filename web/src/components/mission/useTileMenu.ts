import { useCallback, useRef } from 'react';

const LONG_PRESS_MS = 500;

/** Where a menu opens; `keyboard`: move the focus into it. */
export interface MenuAt {
  x: number;
  y: number;
  keyboard?: boolean;
}

/** The place for a menu that a button opens (its click has no position when it came from a key). */
export function menuAtButton(e: React.MouseEvent): MenuAt {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left, y: r.bottom + 4, keyboard: e.detail === 0 };
}

/** Tap (or Enter / Space) opens, long-press or right-click opens the menu. Shared by every session row. */
export function useTileMenu(open: () => void, onMenu: (at: MenuAt) => void) {
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didLongPress = useRef(false);

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    didLongPress.current = false;
    const t = e.touches[0];
    const at = { x: t.clientX, y: t.clientY };
    pressTimer.current = setTimeout(() => {
      didLongPress.current = true;
      onMenu(at);
      if (navigator.vibrate) navigator.vibrate(40);
    }, LONG_PRESS_MS);
  }, [onMenu]);

  const cancelPress = useCallback(() => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  }, []);

  const onClick = useCallback(() => {
    if (didLongPress.current) {
      didLongPress.current = false;
      return;
    }
    open();
  }, [open]);

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    cancelPress();
    // The menu key and Shift+F10 come without a mouse button.
    onMenu({ x: e.clientX, y: e.clientY, keyboard: e.button !== 2 && !didLongPress.current && e.detail === 0 });
  }, [onMenu, cancelPress]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    open();
  }, [open]);

  return { onClick, onTouchStart, onTouchEnd: cancelPress, onTouchCancel: cancelPress, onTouchMove: cancelPress, onContextMenu, onKeyDown };
}

/** Arrow keys walk through the session rows of a list. */
export function walkRows(e: React.KeyboardEvent<HTMLElement>): void {
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  if (!step || (e.target as HTMLElement).tagName === 'INPUT') return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-session-key]')];
  const at = rows.findIndex((r) => r.contains(e.target as Node));
  if (at < 0) return;
  // Also at the ends: the arrow keys would otherwise open the next session (Dashboard).
  e.preventDefault();
  e.stopPropagation();
  rows[at + step]?.focus();
}
