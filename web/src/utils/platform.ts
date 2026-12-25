/** Detect whether we're running inside a Tauri WebView (any platform). */
export function isTauri(): boolean {
  return !!(window as any).__TAURI_INTERNALS__;
}

/** Detect mobile viewport (used as a layout hint, not a platform check). */
export function isMobileViewport(): boolean {
  return window.innerWidth <= 768;
}

/** Detect touch-primary device (phones/tablets). */
export function isTouchDevice(): boolean {
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

/**
 * Detect Tauri mobile (Android or iOS WebView), by platform only.
 * Never by viewport: an iPad reports a Mac user agent, and the old
 * "touch + width <= 768" fallback made a full-width iPad count as desktop
 * (keyboard-height hack on, push registration off, desktop updater on).
 */
export function isTauriMobile(): boolean {
  const p = nativePlatform();
  return p === 'android' || p === 'ios';
}

/**
 * May the message box take the focus without being tapped? Only where that opens
 * no on-screen keyboard. A wide iPad is not a desktop; Safari also gives a tapped
 * button no focus, so taking it back there would follow every tap on any button.
 */
export function mayGrabFocus(): boolean {
  return !isMobileViewport() && !isTauriMobile();
}

/** Tauri desktop (macOS, Linux, Windows). */
export function isTauriDesktop(): boolean {
  return isTauri() && !isTauriMobile();
}

export type NativePlatform = 'browser' | 'desktop' | 'android' | 'ios';

/**
 * Which build is running, for gating native-only features (Herald global
 * shortcuts, earbud button, mic hints). Unlike isTauriMobile() this never uses
 * the viewport: an iPad reports a Mac user agent, so a touch-capable "Mac"
 * inside Tauri is iPadOS.
 */
export function nativePlatform(): NativePlatform {
  if (!isTauri()) return 'browser';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('android')) return 'android';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (ua.includes('macintosh') && navigator.maxTouchPoints > 1) return 'ios';
  return 'desktop';
}

/** Any Tauri build (desktop or mobile app) rather than a browser tab. */
export function isNativeApp(): boolean {
  return nativePlatform() !== 'browser';
}

/**
 * Apply safe area insets for Tauri mobile.
 * On Android, env(safe-area-inset-top) often returns 0 even with edge-to-edge,
 * so we set CSS custom properties with a JS fallback.
 *
 * Gate the fallback on Android UA specifically — on iOS Tauri, viewport-fit=cover
 * is set and WKWebView honors env() with real values (top ~24-44pt, bottom 0
 * on home-button iPads, ~20pt on home-indicator iPads). Injecting Android's
 * 48px / 24px fallback there would clobber correct iOS values.
 */
export function applySafeAreaInsets(): void {
  const ua = navigator.userAgent.toLowerCase();
  if (!ua.includes('android')) return;
  const style = document.documentElement.style;
  // Android status bar is typically 24dp; with edge-to-edge on high-DPI
  // devices this is around 48px. Check if env() already provides a value.
  const test = getComputedStyle(document.documentElement).getPropertyValue('--safe-top').trim();
  if (!test || test === '0px') {
    style.setProperty('--safe-top', '48px');
  }
  // Navigation bar (gesture pill) height — usually 48px on gesture nav
  const testBottom = getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom').trim();
  if (!testBottom || testBottom === '0px') {
    style.setProperty('--safe-bottom', '24px');
  }
}

/**
 * Track visual viewport height and expose as --app-height CSS variable.
 * When the virtual keyboard opens, the visual viewport shrinks. Instead of
 * adding padding, we set the container height to the visible area so the
 * flex layout naturally keeps the input bar above the keyboard.
 *
 * Uses thresholds + debounce to avoid "sliding" during keyboard animations
 * and to ignore small changes from URL bar / autocomplete bar adjustments.
 *
 * On Tauri mobile (Android/iOS), the WebView resizes via adjustResize,
 * so the keyboard is already accounted for and we skip this entirely.
 */

/** Minimum height change to be considered a keyboard event (vs URL bar). */
const KEYBOARD_THRESHOLD = 100;

export interface KeyboardHandler {
  /** Process a viewport resize. Call with the current visualViewport.height. */
  handleResize(viewportHeight: number): void;
  /** Whether the keyboard is currently detected as open. */
  isKeyboardOpen(): boolean;
  /** The current "full" (no-keyboard) baseline height. */
  getFullHeight(): number;
}

/**
 * Create a keyboard height handler. Extracted for testability.
 * @param initialHeight - the viewport height at init time
 * @param setProperty - called with height string when keyboard opens/resizes
 * @param removeProperty - called when keyboard closes
 */
export function createKeyboardHandler(
  initialHeight: number,
  setProperty: (value: string) => void,
  removeProperty: () => void,
): KeyboardHandler {
  let fullHeight = initialHeight;
  let keyboardOpen = false;
  let lastAppliedHeight = initialHeight;

  return {
    handleResize(viewportHeight: number) {
      // Viewport grew back to full size — keyboard closed
      if (viewportHeight >= fullHeight) {
        fullHeight = viewportHeight;
        lastAppliedHeight = viewportHeight;
        if (keyboardOpen) {
          keyboardOpen = false;
          removeProperty();
        }
        return;
      }

      const shrinkFromFull = fullHeight - viewportHeight;

      // Small shrink (< threshold) — URL bar or keyboard closed with URL bar visible
      if (shrinkFromFull < KEYBOARD_THRESHOLD) {
        if (keyboardOpen) {
          // Was keyboard-open, now close to full → keyboard closed
          keyboardOpen = false;
          lastAppliedHeight = viewportHeight;
          removeProperty();
        }
        return;
      }

      // Keyboard is open — but ignore small jitter (< 40px) from autocomplete
      // bar or suggestion strip changes while typing
      const changeFromApplied = Math.abs(viewportHeight - lastAppliedHeight);
      if (keyboardOpen && changeFromApplied < 40) return;

      keyboardOpen = true;
      lastAppliedHeight = viewportHeight;
      setProperty(`${viewportHeight}px`);
    },

    isKeyboardOpen() {
      return keyboardOpen;
    },

    getFullHeight() {
      return fullHeight;
    },
  };
}

export function initKeyboardHeightListener(): void {
  if (isTauriMobile()) return;

  const vv = window.visualViewport;
  if (!vv) return;

  const style = document.documentElement.style;
  const handler = createKeyboardHandler(
    vv.height,
    (value) => style.setProperty('--app-height', value),
    () => style.removeProperty('--app-height'),
  );

  vv.addEventListener('resize', () => handler.handleResize(vv.height));
  // Do NOT set --app-height on init — let CSS 100dvh handle the default
}
