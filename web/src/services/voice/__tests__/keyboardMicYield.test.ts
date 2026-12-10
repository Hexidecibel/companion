/**
 * Giving the mic to the soft keyboard (Gboard voice typing) while a text field
 * is focused on the phone: the focus watcher (debounced leave, keyboard
 * closing), the capture-aware pause, and MicCapture closing / re-opening the
 * Android native mic around it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeyboardMicYield, LEAVE_DEBOUNCE_MS, TextFocusWatcher, isEditableElement, keyboardNeedsMic } from '../keyboardMicYield';
import { MicCapture, type ExternalMicSource } from '../micCapture';
import type { GraphAecMode, HeraldAudioGraph } from '../audioGraph';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  document.body.appendChild(e);
  return e;
}

describe('isEditableElement', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('text inputs, textareas and contenteditable count; buttons, checkboxes, read-only fields do not', () => {
    expect(isEditableElement(el('textarea'))).toBe(true);
    expect(isEditableElement(el('input'))).toBe(true);
    expect(isEditableElement(el('input', { type: 'search' }))).toBe(true);
    expect(isEditableElement(el('input', { type: 'password' }))).toBe(true);
    const ce = el('div', { contenteditable: 'true' });
    const inner = document.createElement('span');
    ce.appendChild(inner);
    expect(isEditableElement(ce)).toBe(true);
    expect(isEditableElement(inner)).toBe(true);
    expect(isEditableElement(el('div', { contenteditable: 'false' }))).toBe(false);
    expect(isEditableElement(el('input', { type: 'checkbox' }))).toBe(false);
    expect(isEditableElement(el('input', { type: 'range' }))).toBe(false);
    expect(isEditableElement(el('input', { readonly: '' }))).toBe(false);
    expect(isEditableElement(el('textarea', { disabled: '' }))).toBe(false);
    expect(isEditableElement(el('button'))).toBe(false);
    expect(isEditableElement(document.body)).toBe(false);
    expect(isEditableElement(null)).toBe(false);
  });
});

describe('keyboardNeedsMic', () => {
  const ua = Object.getOwnPropertyDescriptor(window.navigator, 'userAgent');
  afterEach(() => {
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    if (ua) Object.defineProperty(window.navigator, 'userAgent', ua);
    else delete (window.navigator as { userAgent?: string }).userAgent;
  });
  const setUa = (s: string) => Object.defineProperty(window.navigator, 'userAgent', { value: s, configurable: true });

  it('phone apps and Android browsers yes; desktop app and desktop browsers no', () => {
    setUa('Mozilla/5.0 (X11; Linux x86_64) Chrome/130');
    expect(keyboardNeedsMic()).toBe(false);
    setUa('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile');
    expect(keyboardNeedsMic()).toBe(true);
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    expect(keyboardNeedsMic()).toBe(true);
    setUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    expect(keyboardNeedsMic()).toBe(true);
    setUa('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)');
    expect(keyboardNeedsMic()).toBe(false); // Tauri desktop
  });
});

describe('TextFocusWatcher', () => {
  let changes: boolean[];
  let watcher: TextFocusWatcher;
  let height: number;

  beforeEach(() => {
    vi.useFakeTimers();
    changes = [];
    height = 800;
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => height });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined });
    watcher = new TextFocusWatcher({ onChange: (t) => changes.push(t) });
    watcher.start();
  });
  afterEach(() => {
    watcher.stop();
    (document.activeElement as HTMLElement | null)?.blur?.();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  const resize = (h: number) => {
    height = h;
    window.dispatchEvent(new Event('resize'));
  };

  it('focusing a text field is typing at once (the keyboard is opening)', () => {
    el('textarea').focus();
    expect(changes).toEqual([true]);
    expect(watcher.typing).toBe(true);
  });

  it('leaving is debounced: blur to nothing ends typing only after the delay', () => {
    const t = el('textarea');
    t.focus();
    t.blur();
    expect(watcher.typing).toBe(true);
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS - 1);
    expect(watcher.typing).toBe(true);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([true, false]);
  });

  it('moving between two text fields never flaps', () => {
    const a = el('input');
    const b = el('textarea');
    a.focus();
    b.focus(); // focusout(a) then focusin(b)
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS * 3);
    a.focus();
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS * 3);
    expect(changes).toEqual([true]);
  });

  it('a field blurred then another focused a moment later (custom pickers, re-renders) does not flap', () => {
    const a = el('input');
    const b = el('input');
    a.focus();
    a.blur();
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS / 2);
    b.focus();
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS * 2);
    expect(changes).toEqual([true]);
  });

  it('focus moving to a button (the send / mic button) ends typing after the delay', () => {
    el('textarea').focus();
    el('button').focus();
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS);
    expect(changes).toEqual([true, false]);
  });

  it('non-text controls never count', () => {
    el('input', { type: 'checkbox' }).focus();
    el('button').focus();
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS * 2);
    expect(changes).toEqual([]);
  });

  it('the keyboard closing while the field keeps focus (back key) ends typing; re-opening it resumes', () => {
    const t = el('textarea');
    t.focus();
    resize(450); // keyboard up
    resize(800); // keyboard down, field still focused
    expect(watcher.typing).toBe(true); // debounced
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS);
    expect(watcher.typing).toBe(false);
    resize(450); // tapped the field again: no focusin, the keyboard comes back
    expect(watcher.typing).toBe(true);
    expect(changes).toEqual([true, false, true]);
  });

  it('the keyboard closing AND the field blurring together (blur-on-hide) is one change', () => {
    const t = el('textarea');
    t.focus();
    resize(450);
    resize(800);
    t.blur();
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS);
    expect(changes).toEqual([true, false]);
    // Focusing again later starts fresh.
    t.focus();
    expect(changes).toEqual([true, false, true]);
  });

  it('small height changes (suggestion strip) are not the keyboard closing', () => {
    el('textarea').focus();
    resize(450);
    resize(500);
    resize(430);
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS * 2);
    expect(changes).toEqual([true]);
  });

  it('back from the background with focus gone (no focusout seen while hidden): typing ends', () => {
    el('textarea').focus();
    const spy = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(document.body);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS);
    expect(changes).toEqual([true, false]);
    spy.mockRestore();
  });

  it('back from the background with the field still focused: still typing', () => {
    el('textarea').focus();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS);
    expect(changes).toEqual([true]);
  });

  it('starts typing when mounted with a field already focused; stop() removes the listeners', () => {
    watcher.stop();
    const t = el('textarea');
    t.focus();
    const seen: boolean[] = [];
    const w = new TextFocusWatcher({ onChange: (x) => seen.push(x) });
    const off = w.start();
    expect(seen).toEqual([true]);
    off();
    t.blur();
    vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS * 2);
    expect(seen).toEqual([true]);
  });
});

describe('KeyboardMicYield', () => {
  it('pauses at once when nothing is capturing; leaving resumes', () => {
    const seen: boolean[] = [];
    const y = new KeyboardMicYield((p) => seen.push(p));
    y.setTyping(true);
    expect(y.paused).toBe(true);
    y.setTyping(false);
    expect(seen).toEqual([true, false]);
  });

  it('a capture in progress (a woken command, push-to-talk) finishes before the pause', () => {
    const seen: boolean[] = [];
    const y = new KeyboardMicYield((p) => seen.push(p));
    y.setCapturing(true);
    y.setTyping(true);
    expect(y.paused).toBe(false);
    y.setCapturing(false);
    expect(y.paused).toBe(true);
    expect(seen).toEqual([true]);
  });

  it('a deliberate capture while paused (push-to-talk) keeps it paused', () => {
    const y = new KeyboardMicYield(() => {});
    y.setTyping(true);
    y.setCapturing(true);
    expect(y.paused).toBe(true);
    y.setCapturing(false);
    expect(y.paused).toBe(true);
  });

  it('typing that ends during a capture never pauses', () => {
    const seen: boolean[] = [];
    const y = new KeyboardMicYield((p) => seen.push(p));
    y.setCapturing(true);
    y.setTyping(true);
    y.setTyping(false);
    y.setCapturing(false);
    expect(seen).toEqual([]);
  });
});

describe('MicCapture.setYieldToKeyboard (Android native mic)', () => {
  const flush = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 0));
      for (let j = 0; j < 10; j++) await Promise.resolve();
    }
  };
  const savedAwn = (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;

  beforeEach(() => {
    localStorage.clear();
    (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = class {
      port = { postMessage: vi.fn(), onmessage: null as unknown };
      disconnect() {}
    };
  });
  afterEach(() => {
    (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = savedAwn;
    vi.useRealTimers();
  });

  function make() {
    const graph = {
      context: () => ({ state: 'running', resume: async () => {}, audioWorklet: { addModule: async () => {} } }),
      ensureAec: vi.fn(async () => true),
      attachMic: vi.fn(),
      detachMic: vi.fn(),
      resetAec: vi.fn(),
      cleanedStream: () => ({}) as MediaStream,
      cleanedBus: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      rawBus: () => null,
    } as unknown as HeraldAudioGraph;
    const src = {
      open: vi.fn(async () => ({ node: { disconnect() {} } as unknown as AudioNode, mode: 'in-graph' as GraphAecMode, label: 'Phone microphone', kind: 'builtin' as const })),
      close: vi.fn(() => {}),
    } satisfies ExternalMicSource;
    const mic = new MicCapture(graph);
    mic.setExternalSource(src);
    return { mic, src };
  }

  it('hands-free (the VAD holds the mic): typing closes the native recorder at once; leaving re-opens it', async () => {
    const { mic, src } = make();
    mic.retain();
    await mic.acquireCleaned();
    expect(src.open).toHaveBeenCalledTimes(1);
    mic.setYieldToKeyboard(true);
    expect(mic.isOpen).toBe(false);
    expect(src.close).toHaveBeenCalledTimes(1); // stop_capture: the keyboard can record now
    mic.setYieldToKeyboard(false);
    await flush();
    expect(src.open).toHaveBeenCalledTimes(2);
    expect(mic.isOpen).toBe(true);
    mic.releaseUser();
    mic.release();
  });

  it('after push-to-talk (idle hold): typing closes the mic now, not after the idle delay; leaving does not re-open it', async () => {
    const { mic, src } = make();
    await mic.acquire();
    mic.stop(); // idle timer armed (20 s)
    expect(mic.isOpen).toBe(true);
    mic.setYieldToKeyboard(true);
    expect(mic.isOpen).toBe(false);
    expect(src.close).toHaveBeenCalledTimes(1);
    mic.setYieldToKeyboard(false);
    await flush();
    expect(src.open).toHaveBeenCalledTimes(1);
    expect(mic.isOpen).toBe(false);
  });

  it('a capture running when typing starts finishes; the mic closes right when it stops', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { mic, src } = make();
    const p = mic.start(() => {});
    await vi.advanceTimersByTimeAsync(0);
    await p;
    mic.setYieldToKeyboard(true);
    expect(mic.isOpen).toBe(true); // not cut mid-utterance
    mic.stop();
    await vi.advanceTimersByTimeAsync(40); // the worklet's flush, not the 20 s idle
    expect(mic.isOpen).toBe(false);
    expect(src.close).toHaveBeenCalledTimes(1);
  });

  it('push-to-talk while typing still opens the mic, and closes it as soon as it ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { mic, src } = make();
    mic.setYieldToKeyboard(true);
    const p = mic.start(() => {});
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(mic.isOpen).toBe(true);
    mic.stop();
    await vi.advanceTimersByTimeAsync(40);
    expect(mic.isOpen).toBe(false);
    expect(src.close).toHaveBeenCalledTimes(1);
    mic.setYieldToKeyboard(false);
  });

  it('an open that finishes after its user left, while typing, is closed again', async () => {
    const { mic } = make();
    mic.setYieldToKeyboard(true);
    const p = mic.acquire();
    await p;
    await flush();
    expect(mic.isOpen).toBe(false);
    mic.setYieldToKeyboard(false);
  });
});
