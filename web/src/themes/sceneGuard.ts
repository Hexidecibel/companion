/**
 * A living background that brings the whole app down would do so again at every
 * start, and nobody could get to Settings. So a note is stored before one
 * starts, and taken away once it has run well for a while, or when the app is
 * hidden or closed in the normal way. A note that is still there at the next
 * start means the last one ended in between: backgrounds stay still until the
 * user turns them on again.
 */
import { SCENE_START_KEY, SCENES_PAUSED_KEY } from '../services/storageKeys';

/** This long after its first frame a scene counts as safe. */
export const GOOD_MS = 4000;
/** A note younger than this may belong to another tab that is starting right now: look again later. */
const FRESH_MS = GOOD_MS + 2000;

const read = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* full or blocked: then there is no guard */ }
};

let mine: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;
/** Started, but has not run long enough yet. */
let pending = false;

const mark = () => write(SCENE_START_KEY, (mine = `${Date.now()} ${Math.random().toString(36).slice(2)}`));
const unmark = () => {
  clearTimeout(timer);
  // Only our own: another tab may have started one meanwhile.
  if (mine && read(SCENE_START_KEY) === mine) write(SCENE_START_KEY, null);
  mine = null;
};

function listen(): void {
  if (listening) return;
  listening = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') unmark();
    else if (pending) { mark(); count(); }
  });
  for (const type of ['pagehide', 'beforeunload']) window.addEventListener(type, unmark);
}

const count = () => {
  clearTimeout(timer);
  timer = setTimeout(sceneSafe, GOOD_MS);
};

/** Before the first line of WebGL. */
export function sceneStarting(): void {
  listen();
  pending = true;
  if (document.visibilityState !== 'hidden') mark();
}
/** Its first frame is there: the seconds count from now. */
export function sceneRunning(): void {
  if (pending) count();
}
/** It ran long enough, was taken away, or could not be shown at all. */
export function sceneSafe(): void {
  pending = false;
  unmark();
}

export const scenesPaused = (): boolean => read(SCENES_PAUSED_KEY) !== null;
/** True once: somebody has to be told. */
export const untold = (): boolean => read(SCENES_PAUSED_KEY) === 'new';
export const told = (): void => write(SCENES_PAUSED_KEY, 'told');
export const unpause = (): void => write(SCENES_PAUSED_KEY, null);

let checked: Promise<void> | null = null;
/** Looks once per start of the app whether the last scene ended badly. */
export function checkLastStart(): Promise<void> {
  return (checked ??= (async () => {
    const left = read(SCENE_START_KEY);
    if (left === null) return;
    const age = Date.now() - (parseInt(left, 10) || 0);
    if (age < FRESH_MS) await new Promise((go) => setTimeout(go, FRESH_MS - Math.max(0, age)));
    if (read(SCENE_START_KEY) !== left) return; // the other tab is well
    write(SCENE_START_KEY, null);
    write(SCENES_PAUSED_KEY, 'new');
  })());
}

/** Tests: as after a new start of the app. */
export const forgetStart = (): void => { checked = null; mine = null; pending = false; clearTimeout(timer); };
