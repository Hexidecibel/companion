import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCENE_START_KEY, SCENES_PAUSED_KEY } from '../../services/storageKeys';
import { checkLastStart, forgetStart, GOOD_MS, sceneRunning, sceneSafe, scenesPaused, sceneStarting, told, unpause, untold } from '../sceneGuard';

let visible = 'visible';
const setVisible = (v: string) => { visible = v; document.dispatchEvent(new Event('visibilitychange')); };
const note = () => localStorage.getItem(SCENE_START_KEY);
const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** The app starts again after `later` ms, without any goodbye. */
const nextStart = async (later: number) => {
  forgetStart();
  await go(later);
  const done = checkLastStart();
  await go(10_000);
  await done;
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  forgetStart();
  visible = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible });
});
afterEach(() => { vi.useRealTimers(); });

describe('a scene that takes the app down', () => {
  it('leaves a note, the next start pauses scenes and says so once, and they can be turned on again', async () => {
    sceneStarting();
    expect(note()).not.toBeNull();
    await nextStart(60_000);
    expect(scenesPaused()).toBe(true);
    expect(untold()).toBe(true);
    expect(note()).toBeNull();
    told();
    await nextStart(1000);
    expect(untold()).toBe(false);
    expect(scenesPaused()).toBe(true);
    unpause();
    expect(scenesPaused()).toBe(false);
  });

  it('also when it draws a little first, and when the app comes back at once', async () => {
    sceneStarting();
    sceneRunning();
    await go(GOOD_MS - 500);
    await nextStart(100);
    expect(scenesPaused()).toBe(true);
  });
});

describe('no false alarm', () => {
  it('after some seconds of good running', async () => {
    sceneStarting();
    await go(20_000);
    expect(note(), 'slow to load is not yet good').not.toBeNull();
    sceneRunning();
    await go(GOOD_MS);
    expect(note()).toBeNull();
    await nextStart(100);
    expect(scenesPaused()).toBe(false);
  });

  it.each([
    ['closed quickly', () => window.dispatchEvent(new Event('pagehide'))],
    ['closed quickly on the desktop', () => window.dispatchEvent(new Event('beforeunload'))],
    ['put in the background and ended there', () => setVisible('hidden')],
    ['another theme chosen, or no WebGL', sceneSafe],
  ])('%s', async (_, bye) => {
    sceneStarting();
    sceneRunning();
    await go(500);
    bye();
    expect(note()).toBeNull();
    await nextStart(100);
    expect(scenesPaused()).toBe(false);
  });

  it('the seconds start again when the app comes back from the background', async () => {
    sceneStarting();
    sceneRunning();
    setVisible('hidden');
    await go(60_000);
    setVisible('visible');
    expect(note()).not.toBeNull();
    await go(GOOD_MS);
    expect(note()).toBeNull();
    setVisible('hidden');
    setVisible('visible');
    expect(note()).toBeNull();
  });

  it('a second tab while the first one starts', async () => {
    // The other tab's note, taken away by that tab when it is well.
    localStorage.setItem(SCENE_START_KEY, `${Date.now()} other`);
    const done = checkLastStart();
    await go(3000);
    localStorage.removeItem(SCENE_START_KEY);
    await go(5000);
    await done;
    expect(localStorage.getItem(SCENES_PAUSED_KEY)).toBeNull();
  });

  it('never takes away the note of another tab', () => {
    sceneStarting();
    localStorage.setItem(SCENE_START_KEY, '1 other');
    sceneSafe();
    expect(note()).toBe('1 other');
  });
});
