import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useBackLayer } from '../hooks/useBackLayer';
import { BACK_LEVEL } from '../services/backStack';

export interface ContextMenuItem {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}

export type ContextMenuEntry = ContextMenuItem | null; // null = divider

interface ContextMenuProps {
  items: ContextMenuEntry[];
  position: { x: number; y: number };
  onClose: () => void;
  /** Opened with the keyboard: the focus goes in, the arrow keys move it, and it goes back afterwards. */
  focusFirst?: boolean;
}

export function ContextMenu({ items, position, onClose, focusFirst }: ContextMenuProps) {
  useBackLayer(true, onClose, BACK_LEVEL.top);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Adjust position if menu overflows viewport
    const el = menuRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
      el.style.left = `${Math.max(8, window.innerWidth - rect.width - 8)}px`;
    }
    if (rect.bottom > window.innerHeight) {
      el.style.top = `${Math.max(8, window.innerHeight - rect.height - 8)}px`;
    }
  }, [position]);

  useEffect(() => {
    if (!focusFirst) return;
    const before = document.activeElement as HTMLElement | null;
    const menu = menuRef.current;
    menu?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    return () => {
      if (before?.isConnected && (document.activeElement === document.body || menu?.contains(document.activeElement))) before.focus();
    };
  }, [focusFirst]);

  const handleArrows = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const buttons = [...(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    // The user scrolling away closes the menu. Not the `scroll` event: it also
    // fires when a live conversation auto-scrolls, which closed the menu under
    // the pointer before the click landed.
    const handleUserScroll = (e: Event) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };

    // The finger that opened the menu with a long press is still down and never
    // quite still: only a real move with it is a scroll.
    let from: { x: number; y: number } | null = null;
    const handleTouchMove = (e: TouchEvent) => {
      const t = e.touches?.[0];
      if (t) {
        from ??= { x: t.clientX, y: t.clientY };
        if (Math.hypot(t.clientX - from.x, t.clientY - from.y) < 10) return;
      }
      handleUserScroll(e);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('wheel', handleUserScroll, { passive: true });
    document.addEventListener('touchmove', handleTouchMove, { passive: true });

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('wheel', handleUserScroll);
      document.removeEventListener('touchmove', handleTouchMove);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={menuRef}
      className="context-menu"
      style={{ left: position.x, top: position.y }}
      onKeyDown={handleArrows}
    >
      {items.map((item, i) => {
        if (item === null) {
          return <div key={`d-${i}`} className="context-menu-divider" />;
        }
        return (
          <button
            key={i}
            className={`context-menu-item ${item.danger ? 'danger' : ''} ${item.disabled ? 'disabled' : ''}`}
            onClick={() => {
              if (!item.disabled) {
                item.onClick();
                onClose();
              }
            }}
            disabled={item.disabled}
          >
            {item.label}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
