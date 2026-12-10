/**
 * useHeraldVoiceInput on an Android phone: focusing a text field hands the mic
 * to the keyboard (Gboard voice typing), pauses the follow-up window, and
 * leaving the field takes it back. A desktop browser never does this.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useHeraldVoiceInput, type VoiceInputHost } from '../useHeraldVoiceInput';
import type { HeraldVoiceStatus } from '../../types/herald';
import { heraldSetupStore } from '../../services/heraldSetup/setupStore';
import { getMicCapture } from '../../services/voice/micCapture';
import { LEAVE_DEBOUNCE_MS } from '../../services/voice/keyboardMicYield';

const status: HeraldVoiceStatus = {
  available: true,
  tts: { ready: true, voices: [], defaultVoice: null, sampleRate: 24000 },
  stt: { ready: true, model: 'base.en' },
  wake: { ready: false, models: [] },
  handsFreeOwner: false,
};

function setup() {
  const host: VoiceInputHost = {
    getTransport: () => null,
    connected: true,
    serverStatus: status,
    stopSpeech: vi.fn(),
    openPanel: vi.fn(),
    speaking: false,
    sendVoice: vi.fn(),
  };
  return renderHook(() => useHeraldVoiceInput(host));
}

describe('useHeraldVoiceInput: typing gives the mic to the keyboard', () => {
  const ua = Object.getOwnPropertyDescriptor(window.navigator, 'userAgent');
  const setUa = (s: string) => Object.defineProperty(window.navigator, 'userAgent', { value: s, configurable: true });

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    heraldSetupStore.reset();
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn() }, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  });
  afterEach(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    document.body.innerHTML = '';
    if (ua) Object.defineProperty(window.navigator, 'userAgent', ua);
    else delete (window.navigator as { userAgent?: string }).userAgent;
    vi.useRealTimers();
  });

  it('Android: focus a field -> mic yields and the follow-up window refuses; leave -> back', () => {
    setUa('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile');
    localStorage.setItem('herald_voice_input_prefs', JSON.stringify({ followUp: true }));
    const hook = setup();
    const mic = getMicCapture();
    expect(mic.yieldingToKeyboard).toBe(false);

    const field = document.createElement('textarea');
    document.body.appendChild(field);
    act(() => field.focus());
    expect(mic.yieldingToKeyboard).toBe(true);
    let opened = true;
    act(() => { opened = hook.result.current.openFollowUp(); });
    expect(opened).toBe(false);

    act(() => {
      field.blur();
      vi.advanceTimersByTime(LEAVE_DEBOUNCE_MS);
    });
    expect(mic.yieldingToKeyboard).toBe(false);
    hook.unmount();
  });

  it('a capture in progress is not cut: the yield waits for it to end', () => {
    setUa('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile');
    const hook = setup();
    const mic = getMicCapture();
    const ctl = hook.result.current.controller;
    act(() => { ctl.beginExternal('wake'); }); // a woken command is being captured
    const field = document.createElement('input');
    document.body.appendChild(field);
    act(() => field.focus());
    expect(mic.yieldingToKeyboard).toBe(false);
    act(() => ctl.endExternal());
    expect(mic.yieldingToKeyboard).toBe(true);
    hook.unmount();
    expect(mic.yieldingToKeyboard).toBe(false);
  });

  it('desktop browser: focusing the composer never touches the mic', () => {
    setUa('Mozilla/5.0 (X11; Linux x86_64) Chrome/130');
    const hook = setup();
    const field = document.createElement('textarea');
    document.body.appendChild(field);
    act(() => field.focus());
    expect(getMicCapture().yieldingToKeyboard).toBe(false);
    hook.unmount();
  });
});
