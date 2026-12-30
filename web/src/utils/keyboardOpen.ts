/**
 * Is the on-screen keyboard open? Told by the visible height, so it works where the
 * webview resizes itself (Android and iOS apps) and where only the visual viewport
 * shrinks (Safari). Focus alone says nothing: Android closes the keyboard and leaves
 * the focus in the field. When it cannot be told, the answer is no.
 */

/** Smaller changes are the address bar or the suggestion strip of a hardware keyboard. */
export const KEYBOARD_MIN_PX = 150;
/** How long a height without a focused field has to last before it counts as the full one. */
export const SETTLE_MS = 400;

export interface ViewportReading {
  width: number;
  height: number;
  /** A text field has the focus, and this window has it too. */
  editing: boolean;
}

export interface KeyboardWatch {
  /** The visible size changed. */
  resize(v: ViewportReading): void;
  /** The focus moved. */
  focus(v: ViewportReading): void;
  /** Nothing happened for SETTLE_MS. */
  settle(v: ViewportReading): void;
  isOpen(): boolean;
}

export function createKeyboardWatch(first: ViewportReading): KeyboardWatch {
  let width = first.width;
  let full = first.height;
  let open = false;

  const read = (v: ViewportReading) => {
    if (v.width !== width) {
      // Rotated or split: nothing is known about this shape yet.
      width = v.width;
      full = v.height;
      open = false;
      return;
    }
    if (v.height > full) full = v.height;
    // Once open it stays open without a focused field: Send takes the focus for a moment.
    open = full - v.height >= KEYBOARD_MIN_PX && (v.editing || open);
  };

  return {
    resize: read,
    focus: read,
    settle(v) {
      read(v);
      if (v.editing) return;
      // Small with nothing to type in: a split screen, not a keyboard.
      full = v.height;
      open = false;
    },
    isOpen: () => open,
  };
}

const NO_KEYBOARD = /^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/;

function isEditing(): boolean {
  const el = document.activeElement;
  // Another app has the focus (split screen).
  if (!el || !document.hasFocus()) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !NO_KEYBOARD.test(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

function readViewport(): ViewportReading {
  const vv = window.visualViewport;
  return {
    width: window.innerWidth,
    // Times the scale: pinching in is no keyboard.
    height: vv ? vv.height * (vv.scale || 1) : window.innerHeight,
    editing: isEditing(),
  };
}

let watch: KeyboardWatch | null = null;
const listeners = new Set<() => void>();

function start(): KeyboardWatch {
  const w = createKeyboardWatch(readViewport());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = (step: 'resize' | 'focus' | 'settle') => {
    const before = w.isOpen();
    w[step](readViewport());
    if (step !== 'settle') {
      clearTimeout(timer);
      timer = setTimeout(() => run('settle'), SETTLE_MS);
    }
    if (w.isOpen() !== before) for (const l of [...listeners]) l();
  };
  const onResize = () => run('resize');
  const onFocus = () => run('focus');
  window.visualViewport?.addEventListener('resize', onResize);
  window.addEventListener('resize', onResize);
  document.addEventListener('focusin', onFocus);
  document.addEventListener('focusout', onFocus);
  return w;
}

/** The first caller starts watching; it goes on for the life of the page, so the full height stays known. */
export function subscribeKeyboard(listener: () => void): () => void {
  watch ??= start();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function isKeyboardOpen(): boolean {
  watch ??= start();
  return watch.isOpen();
}
