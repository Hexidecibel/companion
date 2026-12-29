import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useBackLayer } from '../hooks/useBackLayer';
import { BACK_LEVEL } from '../services/backStack';
import { copyToClipboard } from '../utils/clipboard';
import { focusables } from '../utils/focusTrap';
import { isTouchDevice, mayGrabFocus } from '../utils/platform';
import type { TextRange } from '../utils/textAtPoint';

interface SelectTextSheetProps {
  text: string;
  /** Selected when the sheet opens. */
  select?: TextRange | null;
  onClose: () => void;
}

const COPIED_MS = 1500;
/** The click comes this soon after the finger leaves the button, or not at all. */
const PRESS_GRACE_MS = 400;
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/** The part of the page's selection that lies in `box`, which holds one text node. */
function selectionIn(box: HTMLElement | null): TextRange | null {
  const node = box?.firstChild;
  const sel = window.getSelection();
  if (!node || !sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!range.intersectsNode(node)) return null;
  const length = (node as Text).length;
  const start = range.startContainer === node ? range.startOffset : range.comparePoint(node, 0) < 0 ? length : 0;
  const end = range.endContainer === node ? range.endOffset : range.comparePoint(node, length) > 0 ? 0 : length;
  return start < end ? { start, end } : null;
}

function selectIn(box: HTMLElement | null, { start, end }: TextRange): Range | null {
  const node = box?.firstChild;
  const sel = window.getSelection();
  if (!node || !sel) return null;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  sel.removeAllRanges();
  sel.addRange(range);
  return range;
}

/**
 * A message as plain text to select from with the system's own handles. Shows
 * the text it was opened with, whatever happens to the message meanwhile.
 */
export function SelectTextSheet({ text: openedWith, select, onClose }: SelectTextSheetProps) {
  const [text] = useState(openedWith);
  const [opened] = useState(select);
  const [selected, setSelected] = useState<TextRange | null>(null);
  const [copied, setCopied] = useState<'selection' | 'all' | null>(null);
  const [failed, setFailed] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  /** Selection at the moment "Copy selection" was pressed: the tap itself may clear it. */
  const held = useRef<TextRange | null>(null);
  const heldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressedBackdrop = useRef(false);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; });
  useBackLayer(true, onClose, BACK_LEVEL.top);

  const sync = useCallback(() => {
    if (!held.current) setSelected(selectionIn(textRef.current));
  }, []);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // Takes the focus from the message box (and closes the keyboard) first:
    // moving the focus later could drop the selection.
    sheetRef.current?.focus({ preventScroll: true });
    window.getSelection()?.removeAllRanges();
    if (opened && opened.start < opened.end) {
      const range = selectIn(textRef.current, opened);
      const body = bodyRef.current;
      if (range?.getBoundingClientRect && body) {
        const at = range.getBoundingClientRect();
        const box = body.getBoundingClientRect();
        body.scrollTop += at.top - box.top - Math.max(16, (box.height - at.height) / 2);
      }
    }
    sync();
    document.addEventListener('selectionchange', sync);
    return () => {
      document.removeEventListener('selectionchange', sync);
      if (heldTimer.current) clearTimeout(heldTimer.current);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      window.getSelection()?.removeAllRanges();
      // Not where it would bring the on-screen keyboard back.
      if (mayGrabFocus() && previous?.isConnected && previous !== document.body) previous.focus();
    };
  }, [opened, sync]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
      } else if (e.key === 'Tab') {
        const items = sheetRef.current ? focusables(sheetRef.current) : [];
        if (items.length === 0) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length].focus();
      } else if (mod && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        e.stopPropagation();
        selectIn(textRef.current, { start: 0, end: text.length });
      } else if (!mod && !e.altKey) {
        // Arrows and letters must not reach the app's shortcuts behind the sheet.
        e.stopPropagation();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [text]);

  const letGo = () => {
    if (heldTimer.current) clearTimeout(heldTimer.current);
    heldTimer.current = null;
    held.current = null;
    sync();
  };

  const copy = async (what: 'selection' | 'all') => {
    const range = held.current ?? selected;
    if (what === 'selection' && !range) return;
    const ok = await copyToClipboard(what === 'all' ? text : text.slice(range!.start, range!.end));
    if (!textRef.current) return;
    // The tap, or the fallback copy, may have cleared it: it stays for the next copy.
    if (range && !selectionIn(textRef.current)) selectIn(textRef.current, range);
    letGo();
    setFailed(!ok);
    setCopied(ok ? what : null);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => { setCopied(null); setFailed(false); }, COPIED_MS);
  };

  // React events bubble through portals: without the stops, a press in here
  // would also be a press on the message.
  return createPortal(
    <div
      className="modal-overlay select-text-overlay"
      data-focus-trap
      onPointerDown={(e) => { e.stopPropagation(); pressedBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        e.stopPropagation();
        // A selection dragged out of the sheet also ends in a click out here.
        if (e.target === e.currentTarget && pressedBackdrop.current) onClose();
      }}
      onMouseDown={stop}
      onContextMenu={stop}
      onTouchStart={stop}
      onTouchMove={stop}
      onTouchEnd={stop}
      onTouchCancel={stop}
    >
      <div
        ref={sheetRef}
        className="modal-content select-text-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Select text"
        tabIndex={-1}
      >
        <div className="modal-header">
          <h3>Select text</h3>
          <button type="button" className="modal-close select-text-close" onClick={onClose} aria-label="Close">
            {'\u2715'}
          </button>
        </div>
        <div ref={bodyRef} className="select-text-body">
          <div ref={textRef} className="select-text-content">{text}</div>
        </div>
        <div className="select-text-foot">
          {isTouchDevice() && <div className="select-text-hint">Press and hold a word to select it, then drag the ends.</div>}
          <div className="select-text-actions">
            <button
              type="button"
              className="confirm-dialog-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void copy('all')}
            >
              {copied === 'all' ? 'Copied' : 'Copy all'}
            </button>
            <button
              type="button"
              className="confirm-dialog-btn confirm-dialog-btn-primary"
              disabled={!selected}
              onPointerDown={() => {
                if (heldTimer.current) clearTimeout(heldTimer.current);
                held.current = selected;
              }}
              onPointerUp={() => { heldTimer.current = setTimeout(letGo, PRESS_GRACE_MS); }}
              onPointerCancel={letGo}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void copy('selection')}
            >
              {copied === 'selection' ? 'Copied' : 'Copy selection'}
            </button>
          </div>
          <span className={failed ? 'select-text-failed' : 'select-text-status'} role="status">
            {failed ? 'Could not copy' : copied ? 'Copied' : ''}
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// --- One sheet for the whole app: it outlives the message it was opened from ---

interface Opened { id: number; text: string; select: TextRange | null }
let opened: Opened | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const setOpened = (next: Opened | null) => {
  opened = next;
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const closeSheet = () => setOpened(null);

export function openSelectText(text: string, select: TextRange | null): void {
  setOpened({ id: nextId++, text, select });
}

export function SelectTextHost() {
  const now = useSyncExternalStore(subscribe, () => opened);
  return now && <SelectTextSheet key={now.id} text={now.text} select={now.select} onClose={closeSheet} />;
}
