/**
 * Give the microphone to the soft keyboard while the user types.
 *
 * Android (10+) lets only one app hear the mic when the first one records from
 * a privacy-sensitive source (VOICE_COMMUNICATION, which is what echo-cancelled
 * capture uses), and in general favours the app on top: while Companion holds
 * the mic (hands-free wake word, talk-over, or the idle hold after
 * push-to-talk) the keyboard's own voice typing (Gboard's mic key) gets silence
 * ("couldn't receive audio"). So, on the phone apps, a focused text field means
 * "typing": Herald pauses the wake word / talk-over / follow-up window and
 * closes the mic at once, and takes it back when focus leaves text fields.
 *
 * Two parts, both free of React so they can be tested on their own:
 * - `TextFocusWatcher`: is an editable field (input / textarea /
 *   contenteditable) focused with the keyboard up? Entering is immediate (the
 *   keyboard is opening); leaving is debounced, so moving between two fields
 *   (focusout, then focusin a moment later) never flaps the mic. Closing the
 *   keyboard while the field keeps focus (Android's back key) also counts as
 *   leaving when the window resize shows it; re-opening it counts as entering.
 * - `KeyboardMicYield`: turns "typing" into "paused", never cutting a capture
 *   in progress: while one runs (push-to-talk, a woken command, a follow-up),
 *   the pause waits for it to finish and then applies. Once paused, a new
 *   deliberate capture (push-to-talk, a remote trigger) still works; the mic is
 *   closed again as soon as it ends.
 *
 * Desktop apps and desktop browsers never do this: their OS shares the mic
 * between apps (macOS dictation, Windows voice typing work alongside), and
 * pausing the wake word whenever the composer has focus would make hands-free
 * useless at a desk.
 */
import { nativePlatform } from '../../utils/platform';

/** Leaving a text field counts only after this long (field-to-field moves, keyboard animations). */
export const LEAVE_DEBOUNCE_MS = 400;
/** A window height drop larger than this, with a text field focused, is the keyboard. */
const KEYBOARD_MIN_PX = 100;

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);

/** The element takes typed text (so the soft keyboard is up for it). */
export function isEditableElement(el: Element | null | undefined): boolean {
  if (!el || typeof (el as HTMLElement).tagName !== 'string') return false;
  const h = el as HTMLElement;
  const tag = h.tagName.toLowerCase();
  if (tag === 'textarea') return !(h as HTMLTextAreaElement).readOnly && !(h as HTMLTextAreaElement).disabled;
  if (tag === 'input') {
    const i = h as HTMLInputElement;
    return TEXT_INPUT_TYPES.has((i.getAttribute('type') ?? '').toLowerCase()) && !i.readOnly && !i.disabled;
  }
  if (h.isContentEditable) return true;
  // jsdom does not compute isContentEditable: honour the attribute up the tree.
  const ce = h.closest?.('[contenteditable]');
  return !!ce && ce.getAttribute('contenteditable') !== 'false';
}

/** The platforms where the keyboard needs the mic to itself: the phone apps, and Android browsers. */
export function keyboardNeedsMic(): boolean {
  const p = nativePlatform();
  if (p === 'android' || p === 'ios') return true;
  if (p !== 'browser' || typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent);
}

export interface TextFocusWatcherOptions {
  onChange: (typing: boolean) => void;
  doc?: Document;
  win?: Window;
  leaveDelayMs?: number;
}

/** Tracks "a text field is focused with the keyboard up". See the file comment. */
export class TextFocusWatcher {
  private _typing = false;
  private leaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The keyboard was closed while the field kept focus. */
  private keyboardDismissed = false;
  private fullHeight = 0;
  private keyboardUp = false;
  private readonly doc: Document;
  private readonly win: Window;
  private readonly leaveDelay: number;
  private readonly offs: Array<() => void> = [];

  constructor(private opts: TextFocusWatcherOptions) {
    this.doc = opts.doc ?? document;
    this.win = opts.win ?? window;
    this.leaveDelay = opts.leaveDelayMs ?? LEAVE_DEBOUNCE_MS;
  }

  get typing(): boolean {
    return this._typing;
  }

  start(): () => void {
    const on = <K extends string>(target: EventTarget, type: K, fn: (e: Event) => void, capture = false) => {
      target.addEventListener(type, fn, capture);
      this.offs.push(() => target.removeEventListener(type, fn, capture));
    };
    on(this.doc, 'focusin', (e) => this.onFocusIn(e), true);
    on(this.doc, 'focusout', () => this.scheduleCheck(), true);
    on(this.doc, 'visibilitychange', () => {
      // Back in front: the field may have lost focus while hidden (no event then).
      if (this.doc.visibilityState === 'visible') this.scheduleCheck();
    });
    this.fullHeight = this.height();
    const onResize = () => this.onResize();
    on(this.win, 'resize', onResize);
    const vv = this.win.visualViewport;
    if (vv) on(vv, 'resize', onResize);
    // Already typing when started (the hook mounts with a field focused).
    if (this.editableFocused()) this.set(true);
    return () => this.stop();
  }

  stop(): void {
    this.offs.splice(0).forEach((off) => off());
    this.clearLeave();
  }

  private height(): number {
    return this.win.visualViewport?.height ?? this.win.innerHeight ?? 0;
  }

  private editableFocused(): boolean {
    return isEditableElement(this.doc.activeElement);
  }

  private onFocusIn(e: Event): void {
    if (!isEditableElement(e.target as Element | null) && !this.editableFocused()) {
      // Focus moved to a button / the page: leaving, after the debounce.
      this.scheduleCheck();
      return;
    }
    this.keyboardDismissed = false;
    this.clearLeave();
    this.set(true);
  }

  /** Re-check after the debounce: still in a text field (with the keyboard up)? */
  private scheduleCheck(): void {
    this.clearLeave();
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null;
      const typing = this.editableFocused() && !this.keyboardDismissed;
      if (!this.editableFocused()) this.keyboardDismissed = false;
      this.set(typing);
    }, this.leaveDelay);
  }

  private onResize(): void {
    const h = this.height();
    if (!h) return;
    if (h >= this.fullHeight || this.fullHeight - h < KEYBOARD_MIN_PX) {
      if (h > this.fullHeight) this.fullHeight = h;
      if (!this.keyboardUp) return;
      // Keyboard closed. A field that keeps focus is no longer being typed in.
      this.keyboardUp = false;
      if (this.editableFocused()) {
        this.keyboardDismissed = true;
        this.scheduleCheck();
      }
      return;
    }
    if (this.keyboardUp) return;
    this.keyboardUp = true;
    // Keyboard (re)opened on a field that kept focus (tapping it again fires no focusin).
    if (this.editableFocused()) {
      this.keyboardDismissed = false;
      this.clearLeave();
      this.set(true);
    }
  }

  private clearLeave(): void {
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = null;
  }

  private set(typing: boolean): void {
    if (this._typing === typing) return;
    this._typing = typing;
    this.opts.onChange(typing);
  }
}

/**
 * "Typing" + "a capture is running" -> "paused". A capture in progress when
 * typing starts finishes first; leaving the field un-pauses at once.
 */
export class KeyboardMicYield {
  private typing = false;
  private capturing = false;
  private _paused = false;

  constructor(private onChange: (paused: boolean) => void) {}

  get paused(): boolean {
    return this._paused;
  }

  setTyping(on: boolean): void {
    this.typing = on;
    this.apply();
  }

  setCapturing(on: boolean): void {
    this.capturing = on;
    this.apply();
  }

  private apply(): void {
    let next = this._paused;
    if (!this.typing) next = false;
    // Pause only between captures; once paused, a new deliberate capture keeps it paused.
    else if (!this.capturing) next = true;
    if (next === this._paused) return;
    this._paused = next;
    this.onChange(next);
  }
}
