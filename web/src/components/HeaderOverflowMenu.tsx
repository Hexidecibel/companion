import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackLayer } from '../hooks/useBackLayer';

export interface OverflowMenuItem {
  /** Stable key + visible label */
  label: string;
  onClick: () => void;
  /** Optional trailing annotation, e.g. a count like "(3)" */
  badge?: string | number;
  /** The badge asks for something (amber). */
  attention?: boolean;
  /** Highlight as active (e.g. an open/toggled view) */
  active?: boolean;
  disabled?: boolean;
}

export interface MenuPlacement {
  top: number;
  left: number;
  /** Set when the menu is taller than the room it has (it then scrolls). */
  maxHeight?: number;
}

interface Box { top: number; bottom: number; left: number; right: number }

const GAP = 4;
const MARGIN = 8;

/**
 * Where to put a dropdown of `menu` size for a trigger at `trigger`, inside a
 * viewport of `vp` (the visual viewport: it shrinks when the keyboard is up).
 * Right-aligned under the trigger by default, nudged in from either edge; it
 * opens upward when there is more room above, and gets a max height (scroll)
 * when it fits neither way. `up`: above the trigger whenever it fits there.
 */
export function placeMenu(
  trigger: Box,
  menu: { width: number; height: number },
  vp: { width: number; height: number; top?: number },
  up = false,
): MenuPlacement {
  const vTop = vp.top ?? 0;
  const vBottom = vTop + vp.height;
  const maxLeft = vp.width - MARGIN - menu.width;
  const left = Math.max(MARGIN, Math.min(trigger.right - menu.width, maxLeft));
  const below = vBottom - MARGIN - (trigger.bottom + GAP);
  const above = trigger.top - GAP - (vTop + MARGIN);
  if (up && menu.height <= above) return { top: trigger.top - GAP - menu.height, left };
  if (menu.height <= below) return { top: trigger.bottom + GAP, left };
  if (menu.height <= above) return { top: trigger.top - GAP - menu.height, left };
  if (above > below) {
    const h = Math.max(0, above);
    return { top: trigger.top - GAP - h, left, maxHeight: h };
  }
  return { top: trigger.bottom + GAP, left, maxHeight: Math.max(0, below) };
}

function visualViewportBox(): { width: number; height: number; top: number } {
  const vv = window.visualViewport;
  return vv
    ? { width: Math.min(vv.width, window.innerWidth), height: vv.height, top: vv.offsetTop }
    : { width: window.innerWidth, height: window.innerHeight, top: 0 };
}

interface HeaderOverflowMenuProps {
  items: OverflowMenuItem[];
  /**
   * Optional visible label for the trigger. When provided, the trigger renders
   * as a labeled button ("<label> ▾") instead of the bare "⋮" kebab — used for
   * the mobile "Tools" dropdown.
   */
  label?: string;
  /** For a trigger at the bottom of the screen. */
  up?: boolean;
  /** Extra class for the trigger. */
  className?: string;
  /** Count on the trigger, with the look of `badgeClassName`. */
  badge?: string | number;
  badgeClassName?: string;
  /** A dot on the trigger: something inside waits for an answer. */
  attention?: boolean;
  /** What badge and dot mean, for screen readers. */
  hint?: string;
}

/**
 * Compact dropdown menu for the session header on mobile.
 *
 * Renders a trigger button (either a labeled "<label> ▾" control or the bare
 * "⋮" kebab) that opens a dropdown anchored to the trigger. Reuses the app's
 * existing `.context-menu` popup styling so it matches the message context
 * menu / other dropdowns. Closes on selection, outside tap, scroll, and
 * Escape. Each item invokes the same handler the original header button used —
 * no behavior change.
 */
export function HeaderOverflowMenu({ items, label, up = false, className, badge, badgeClassName, attention, hint }: HeaderOverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<MenuPlacement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useBackLayer(open, () => setOpen(false));

  // Anchor the menu to the trigger, kept fully inside the visible viewport.
  // The menu first renders hidden so its real size can be measured.
  const place = useCallback(() => {
    const el = triggerRef.current;
    const menu = menuRef.current;
    if (!el || !menu) return;
    const r = el.getBoundingClientRect();
    setPos(placeMenu(
      { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
      // scrollHeight leaves out the border.
      { width: menu.offsetWidth, height: menu.scrollHeight + menu.offsetHeight - menu.clientHeight },
      visualViewportBox(),
      up,
    ));
  }, [up]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    place();
    // An item that comes or goes changes the height, and with it the place.
  }, [open, place, items.length]);

  // The keyboard opening/closing resizes the visual viewport: re-place.
  useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    vv?.addEventListener('resize', place);
    window.addEventListener('resize', place);
    return () => {
      vv?.removeEventListener('resize', place);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  // Outside tap / scroll / Escape close handling (matches ContextMenu).
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScroll = (e: Event) => {
      // Scrolling the menu itself (when it has a max height) keeps it open.
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    // Below the chat the trigger stays where it is, and new messages scroll the chat by themselves.
    if (!up) window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open, up]);

  if (items.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        className={`${label ? 'session-header-btn session-header-tools-btn' : 'session-header-overflow-btn'}${className ? ` ${className}` : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={label ?? 'More actions'}
        aria-label={`${label ?? 'More actions'}${hint ? `, ${hint}` : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {label ? (
          <>
            <span>{label}</span>
            {badge != null && <span className={badgeClassName}>{badge}</span>}
            {attention && <span className="header-overflow-dot" />}
            {/* No room for it in the row above the message box. */}
            {!up && <span className="session-header-tools-chevron">{'▾'}</span>}
          </>
        ) : (
          /* Vertical ellipsis (kebab) */
          '⋮'
        )}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="context-menu header-overflow-menu"
            role="menu"
            style={pos
              ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight, overflowY: pos.maxHeight != null ? 'auto' : undefined }
              : { top: 0, left: 0, visibility: 'hidden' }}
          >
            {items.map((item) => (
              <button
                key={item.label}
                role="menuitem"
                className={`context-menu-item header-overflow-item ${item.active ? 'active' : ''} ${item.disabled ? 'disabled' : ''}`}
                disabled={item.disabled}
                onClick={() => {
                  if (item.disabled) return;
                  item.onClick();
                  setOpen(false);
                }}
              >
                <span className="header-overflow-label">{item.label}</span>
                {item.badge != null && item.badge !== '' && (
                  <span className={`header-overflow-badge${item.attention ? ' header-overflow-badge-attention' : ''}`}>{item.badge}</span>
                )}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
