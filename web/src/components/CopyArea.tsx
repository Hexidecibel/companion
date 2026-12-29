import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { openSelectText } from './SelectTextSheet';
import { copyToClipboard } from '../utils/clipboard';
import { openExternal } from '../utils/externalLinks';
import { formatFullTime } from '../utils/messageTime';
import { pressAt, previewText, snapshotText } from '../utils/textAtPoint';
import { extractUrls, linkLabels, uniqueUrls } from '../utils/urls';

const LONG_PRESS_MS = 600;
/** A finger that moved further is scrolling. */
const MOVE_PX = 10;
/** A contextmenu event this soon after a touch belongs to it. */
const TOUCH_MENU_MS = 1000;
const MAX_LINKS = 5;
const TIP_MS = 1200;
/** Controls keep their own press: answers, buttons, inputs. */
const CONTROL = 'button, input, textarea, select, label, [role="button"]:not(.md-file-link), [role="checkbox"]';

/** An inline code span that a tap copies: not a link, a file link, or part of a code block. */
export const tapCopyTarget = (target: Element): Element | null => {
  if (target.closest(`a, pre, .md-file-link-code, .md-file-link, ${CONTROL}`)) return null;
  const code = target.closest('code');
  return code?.closest('.copy-area') ? code : null;
};

interface CopyAreaProps {
  children: ReactNode;
  className?: string;
  /** No menu and no tap to copy (a message that is still being sent). */
  disabled?: boolean;
  /** What the last item copies, as written. Without it: the text on screen. */
  content?: string;
  copyLabel?: string;
  /** List the links in `content`. */
  links?: boolean;
  /** Sent time, at the top of the menu. */
  time?: number;
  /** More items at the end. */
  extra?: ContextMenuEntry[];
  onClick?: (e: React.MouseEvent) => void;
}

interface Point { x: number; y: number }

/**
 * Chat text that can be copied in parts: long-press or right-click opens a
 * menu for what is under the finger, a tap on inline code copies it.
 */
export function CopyArea(props: CopyAreaProps) {
  const { children, className, disabled, onClick } = props;
  const latest = useRef(props);
  latest.current = props;
  const [menu, setMenu] = useState<(Point & { items: ContextMenuEntry[] }) | null>(null);
  const [tip, setTip] = useState<(Point & { text: string; below: boolean }) | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchAt = useRef<Point | null>(null);
  /** When the last touch ended; Infinity while the finger is down. */
  const lastTouch = useRef(-Infinity);
  /** This touch has opened the menu already (Android also sends contextmenu). */
  const didLongPress = useRef(false);
  /** Text selected when a mouse button went down; null: no press seen. */
  const selectedBefore = useRef<string | null>(null);
  const downAt = useRef<Point | null>(null);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => () => {
    clearTimer();
    if (tipTimer.current) clearTimeout(tipTimer.current);
  }, []);

  const copy = useCallback(async (text: string, at: Point, below = false) => {
    const ok = await copyToClipboard(text);
    const edge = 56;
    setTip({
      x: Math.min(Math.max(at.x, edge), Math.max(edge, window.innerWidth - edge)),
      y: at.y,
      below: below || at.y < 48,
      text: ok ? 'Copied' : 'Could not copy',
    });
    if (tipTimer.current) clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => setTip(null), TIP_MS);
  }, []);

  const menuItems = useCallback((root: Element, target: Element, at: Point, selection: string | null) => {
    const { content, copyLabel = 'Copy all', links, time } = latest.current;
    const press = pressAt(root, target, at.x, at.y);
    const items: ContextMenuEntry[] = [];
    const add = (label: string, run: () => void) => items.push({ label, onClick: run });
    const divide = () => { if (items.length > 0 && items[items.length - 1] !== null) items.push(null); };

    if (time !== undefined) {
      items.push({ label: formatFullTime(time, Date.now()), onClick: () => {}, disabled: true });
      divide();
    }

    const { token, codeLine, codeBlock } = press;
    if (selection) add('Copy selection', () => void copy(selection, at));
    if (token && token.value !== selection) add(`Copy "${previewText(token.value)}"`, () => void copy(token.value, at));
    if (token?.href) add('Open Link', () => void openExternal(token.href!));
    if (codeLine && codeLine !== selection) add(`Copy line "${previewText(codeLine)}"`, () => void copy(codeLine, at));
    if (codeBlock) add(codeBlock.label, () => void copy(codeBlock.text, at));
    const img = target.closest('img');
    if (img && root.contains(img)) add('Save image', () => window.open(img.src, '_blank'));
    if (press.text.trim()) add('Select text', () => openSelectText(press.text, press.select));

    if (links && content) {
      const urls = uniqueUrls(extractUrls(content), token?.href ? [token.href] : []).slice(0, MAX_LINKS);
      divide();
      linkLabels(urls).forEach((label, i) => add(`Copy ${label}`, () => void copy(urls[i], at)));
    }

    divide();
    // The message as it is when tapped: it may have grown since.
    add(copyLabel, () => void copy(latest.current.content ?? press.text, at));
    items.push(...(latest.current.extra ?? []));

    return items;
  }, [copy]);

  const show = (root: Element, target: Element, at: Point, touch: boolean, selection: string | null = null) => {
    const items = menuItems(root, target, at, selection);
    // The system may have selected the pressed word: its bar would cover the menu.
    if (touch) window.getSelection()?.removeAllRanges();
    // Above the finger, so it is not covered.
    setMenu({ x: at.x, y: touch ? at.y - 20 : at.y, items });
    if (touch && navigator.vibrate) navigator.vibrate(50);
  };

  // Events from the menu bubble here through its portal.
  const isOwn = (e: React.SyntheticEvent) => e.currentTarget.contains(e.target as Node);
  const isPressable = (e: React.SyntheticEvent) => {
    if (!isOwn(e)) return false;
    const control = (e.target as Element).closest(CONTROL);
    return !control || !e.currentTarget.contains(control);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    clearTimer();
    if (!isOwn(e)) return;
    didLongPress.current = false;
    touchAt.current = null;
    lastTouch.current = Infinity;
    if (e.touches.length !== 1 || !isPressable(e)) return;
    const at = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    const root = e.currentTarget;
    const target = e.target as Element;
    touchAt.current = at;
    timer.current = setTimeout(() => {
      timer.current = null;
      didLongPress.current = true;
      show(root, target, at, true);
    }, LONG_PRESS_MS);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchAt.current || !timer.current) return;
    const { clientX, clientY } = e.touches[0];
    if (Math.hypot(clientX - touchAt.current.x, clientY - touchAt.current.y) > MOVE_PX) clearTimer();
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    clearTimer();
    lastTouch.current = performance.now();
    // No click after a long press.
    if (didLongPress.current && isOwn(e) && e.cancelable) e.preventDefault();
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!isPressable(e)) return;
    e.preventDefault();
    const pointer = (e.nativeEvent as PointerEvent).pointerType;
    const touch = pointer ? pointer !== 'mouse' : performance.now() - lastTouch.current < TOUCH_MENU_MS;
    const target = e.target as Element;
    if (touch) {
      // Android: before our timer is up. Windows: when the finger lifts, after it.
      clearTimer();
      if (didLongPress.current) return;
      didLongPress.current = true;
      show(e.currentTarget, target, touchAt.current ?? { x: e.clientX, y: e.clientY }, true);
      return;
    }
    // Some systems select the word under a right-click: only what was selected before counts.
    const sel = window.getSelection();
    const text = sel?.toString() ?? '';
    const mine = !!text.trim() && !!sel?.rangeCount && sel.getRangeAt(0).intersectsNode(e.currentTarget)
      && (selectedBefore.current === null || selectedBefore.current === text);
    selectedBefore.current = null;
    show(e.currentTarget, target, { x: e.clientX, y: e.clientY }, false, mine ? text : null);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!isOwn(e)) return;
    if (performance.now() - lastTouch.current > TOUCH_MENU_MS) didLongPress.current = false;
    selectedBefore.current = window.getSelection()?.toString() ?? '';
    downAt.current = { x: e.clientX, y: e.clientY };
  };

  const handleClick = (e: React.MouseEvent) => {
    if (isOwn(e)) {
      const before = selectedBefore.current;
      const down = downAt.current;
      selectedBefore.current = null;
      downAt.current = null;
      const code = tapCopyTarget(e.target as Element);
      const moved = !!down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > MOVE_PX;
      if (code && e.detail < 2 && !didLongPress.current && !moved && !before && !window.getSelection()?.toString()) {
        // Not also a click on the conversation, which puts the focus in the message box.
        e.stopPropagation();
        const rects = Array.from(code.getClientRects());
        const rect = rects.find((r) => e.clientY >= r.top && e.clientY <= r.bottom) ?? rects[0] ?? code.getBoundingClientRect();
        const below = rect.top < 48;
        // Links inside are shown shortened: take the text as it was written.
        void copy(snapshotText(code).text, { x: rect.left + rect.width / 2, y: below ? rect.bottom : rect.top }, below);
      }
    }
    onClick?.(e);
  };

  if (disabled) return <div className={className} onClick={onClick}>{children}</div>;

  return (
    <div
      className={`copy-area${className ? ` ${className}` : ''}`}
      onContextMenu={handleContextMenu}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => { clearTimer(); lastTouch.current = performance.now(); }}
      onMouseDown={handleMouseDown}
      onClick={handleClick}
    >
      {children}
      {menu && <ContextMenu items={menu.items} position={menu} onClose={() => setMenu(null)} />}
      {tip && createPortal(
        <div className={`copied-tip${tip.below ? ' copied-tip-below' : ''}`} style={{ left: tip.x, top: tip.y }} role="status">
          {tip.text}
        </div>,
        document.body,
      )}
    </div>
  );
}
