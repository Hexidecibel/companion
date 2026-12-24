import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const onBackButtonPress = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock('@tauri-apps/api/app', () => ({ onBackButtonPress: (...a: unknown[]) => onBackButtonPress(...a) }));

import {
  BACK_LEVEL, BURST_QUIET_MS, EXIT_WINDOW_MS, backLayerCount, handleBackPress, isExitHintVisible,
  isNativeBackActive, onExitHintChange, openBackLayer, resetBackStack, startNativeBack,
} from '../backStack';
import { setNativeEnv } from '../../test/nativeEnv';

const leave = vi.fn();
const press = () => handleBackPress(leave);

/** A layer that takes itself off the stack when closed, like useBackLayer does. */
function layer(name: string, log: string[], level?: number): () => void {
  const off = openBackLayer(() => { log.push(name); off(); }, level);
  return off;
}

beforeEach(() => {
  vi.useFakeTimers();
  leave.mockReset();
  invoke.mockReset().mockResolvedValue(undefined);
  onBackButtonPress.mockReset().mockResolvedValue({});
  resetBackStack();
});
afterEach(() => {
  setNativeEnv('browser');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('layers', () => {
  it('closes exactly the top layer per press', () => {
    const log: string[] = [];
    layer('session', log);
    layer('terminal', log);
    layer('menu', log);
    press();
    expect(log).toEqual(['menu']);
    press();
    press();
    expect(log).toEqual(['menu', 'terminal', 'session']);
    expect(leave).not.toHaveBeenCalled();
  });

  it('a lower level opened later stays below (page under a dialog, child effects first)', () => {
    const log: string[] = [];
    layer('dialog in session', log, BACK_LEVEL.inSession);
    layer('session', log, BACK_LEVEL.session);
    layer('root dialog', log, BACK_LEVEL.rootDialogs);
    press(); press(); press();
    expect(log).toEqual(['dialog in session', 'session', 'root dialog']);
  });

  it('a layer closed on screen is gone: the next press closes the one below', () => {
    const log: string[] = [];
    layer('session', log);
    const closeTerminal = layer('terminal', log);
    closeTerminal();
    closeTerminal(); // twice is harmless
    press();
    expect(log).toEqual(['session']);
    expect(backLayerCount()).toBe(0);
  });

  it('never leaves while a layer refuses to close', () => {
    const close = vi.fn();
    openBackLayer(close);
    for (let i = 0; i < 6; i++) { press(); vi.advanceTimersByTime(700); }
    expect(close).toHaveBeenCalledTimes(6);
    expect(isExitHintVisible()).toBe(false);
    expect(leave).not.toHaveBeenCalled();
  });
});

describe('at the root', () => {
  it('first press shows the hint, a second within the window leaves', () => {
    press();
    expect(isExitHintVisible()).toBe(true);
    expect(leave).not.toHaveBeenCalled();
    vi.advanceTimersByTime(EXIT_WINDOW_MS - 100);
    press();
    expect(leave).toHaveBeenCalledTimes(1);
    expect(isExitHintVisible()).toBe(false);
  });

  it('the hint goes away and a later press starts over', () => {
    const changed = vi.fn();
    const off = onExitHintChange(changed);
    press();
    vi.advanceTimersByTime(EXIT_WINDOW_MS + 1);
    expect(isExitHintVisible()).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
    press();
    expect(leave).not.toHaveBeenCalled();
    expect(isExitHintVisible()).toBe(true);
    off();
  });

  it('mashing back out of the layers never leaves or shows the hint, however long it lasts', () => {
    const log: string[] = [];
    layer('session', log);
    layer('terminal', log);
    for (let i = 0; i < 30; i++) { press(); vi.advanceTimersByTime(150); }
    expect(log).toEqual(['terminal', 'session']);
    expect(isExitHintVisible()).toBe(false);
    expect(leave).not.toHaveBeenCalled();
    vi.advanceTimersByTime(BURST_QUIET_MS);
    press();
    expect(isExitHintVisible()).toBe(true);
  });

  it('opening something while the hint shows cancels it', () => {
    const log: string[] = [];
    press();
    layer('session', log);
    expect(isExitHintVisible()).toBe(false);
    press();
    vi.advanceTimersByTime(BURST_QUIET_MS);
    press();
    expect(leave).not.toHaveBeenCalled();
  });
});

describe('startNativeBack', () => {
  it.each(['browser', 'desktop', 'ios'] as const)('%s: never touches the back button', async (env) => {
    setNativeEnv(env);
    expect(await startNativeBack()).toBe(false);
    expect(onBackButtonPress).not.toHaveBeenCalled();
    expect(isNativeBackActive()).toBe(false);
  });

  it('android: one listener; the history handlers stand down from the first press', async () => {
    setNativeEnv('android');
    expect(await startNativeBack()).toBe(true);
    await startNativeBack();
    expect(onBackButtonPress).toHaveBeenCalledTimes(1);
    expect(isNativeBackActive()).toBe(false);
    onBackButtonPress.mock.calls[0][0]({ canGoBack: false });
    expect(isNativeBackActive()).toBe(true);
    expect(isExitHintVisible()).toBe(true);
  });

  it('android: leaves by moving the app to the background; a failure does nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setNativeEnv('android');
    await startNativeBack();
    const back = onBackButtonPress.mock.calls[0][0];
    invoke.mockRejectedValueOnce(new Error('unknown command'));
    back({}); back({});
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith('plugin:herald-native|move_to_background');
  });

  it('android: registering fails, so the history handling stays in charge', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setNativeEnv('android');
    onBackButtonPress.mockRejectedValue(new Error('not allowed'));
    expect(await startNativeBack()).toBe(false);
    expect(isNativeBackActive()).toBe(false);
  });
});
