/**
 * The Android app's back button.
 *
 * Everything that covers something else (menu, sheet, modal, terminal,
 * conversation, page) is a layer on one in-memory stack, registered with
 * useBackLayer. A back press closes exactly the top layer. At the root list the
 * first press shows "Press back again to exit", a second one within
 * EXIT_WINDOW_MS sends the app to the background (like Home).
 *
 * Only the Android app acts on it, once the native listener delivers presses.
 * Browsers, iOS and desktop never do; they (and Android until then, or if
 * registering fails) keep the history-based handling in App.tsx / Dashboard.tsx.
 */
import { flushSync } from 'react-dom';
import { nativePlatform } from '../utils/platform';

/** Where a layer sits. Equal levels: the one opened last is on top. */
export const BACK_LEVEL = {
  /** App screens in place of the dashboard: settings, concierge. */
  screen: 0,
  /** Dialogs of the root list; hidden under any page opened over it. */
  rootDialogs: 5,
  agents: 10,
  inAgents: 15,
  session: 20,
  inSession: 25,
  herald: 30,
  inHerald: 35,
  /** Drawn above everything (portals, app-wide dialogs). */
  top: 100,
} as const;

/** The second press at the root must come within this. */
export const EXIT_WINDOW_MS = 2000;
/** Root presses this soon after a layer closed (or after another ignored press) are a burst: ignored. */
export const BURST_QUIET_MS = 500;

interface Layer {
  level: number;
  close: () => void;
}

/** Bottom to top. */
let layers: Layer[] = [];
let quietSince = -Infinity;
let hintTimer: ReturnType<typeof setTimeout> | null = null;
let hintUntil = -Infinity;
const hintListeners = new Set<() => void>();
let nativeActive = false;
let starting: Promise<boolean> | null = null;

function setHint(on: boolean): void {
  if (!on && !hintTimer) return;
  if (hintTimer) clearTimeout(hintTimer);
  hintTimer = on ? setTimeout(() => setHint(false), EXIT_WINDOW_MS) : null;
  hintUntil = on ? performance.now() + EXIT_WINDOW_MS : -Infinity;
  for (const fn of hintListeners) fn();
}

/** "Press back again to exit" is showing (for useSyncExternalStore). */
export const isExitHintVisible = (): boolean => hintTimer !== null;
export function onExitHintChange(fn: () => void): () => void {
  hintListeners.add(fn);
  return () => { hintListeners.delete(fn); };
}

/** Put a layer on the stack; the returned function takes it off again. */
export function openBackLayer(close: () => void, level: number = BACK_LEVEL.top): () => void {
  const layer: Layer = { level, close };
  const above = layers.findIndex((l) => l.level > level);
  layers.splice(above < 0 ? layers.length : above, 0, layer);
  setHint(false);
  return () => {
    const i = layers.indexOf(layer);
    if (i < 0) return;
    layers.splice(i, 1);
    quietSince = performance.now();
  };
}

/** One back press. */
export function handleBackPress(leaveApp: () => void): void {
  const top = layers[layers.length - 1];
  if (top) {
    // Commit now: the next press must already see the new stack.
    flushSync(() => top.close());
    quietSince = performance.now();
    return;
  }
  const now = performance.now();
  if (now - quietSince < BURST_QUIET_MS) {
    // Still mashing back out of the layers: stay on the list until it stops.
    quietSince = now;
    return;
  }
  if (now < hintUntil) {
    setHint(false);
    leaveApp();
    return;
  }
  setHint(true);
}

/**
 * Back presses reach the stack, so the history (popstate) handlers must stand
 * down. True from the first press that arrived, not from registering: an app
 * whose MainActivity still lets wry handle back never delivers one, and then
 * the history handling has to keep working.
 */
export const isNativeBackActive = (): boolean => nativeActive;

async function moveToBackground(): Promise<void> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('plugin:herald-native|move_to_background');
  } catch (err) {
    console.warn('[back] could not leave the app', err);
  }
}

/**
 * Android app: take over the back button. Resolves to false (and the native
 * default, WebView history then exit, stays in charge) anywhere else or when
 * registering fails.
 */
export function startNativeBack(): Promise<boolean> {
  if (nativePlatform() !== 'android') return Promise.resolve(false);
  starting ??= (async () => {
    try {
      const { onBackButtonPress } = await import('@tauri-apps/api/app');
      await onBackButtonPress(() => {
        nativeActive = true;
        handleBackPress(() => { void moveToBackground(); });
      });
      return true;
    } catch (err) {
      console.warn('[back] native back button unavailable, using history', err);
      return false;
    }
  })();
  return starting;
}

// --- tests only ---
export function resetBackStack(): void {
  setHint(false);
  layers = [];
  quietSince = -Infinity;
  nativeActive = false;
  starting = null;
}
export const backLayerCount = (): number => layers.length;
