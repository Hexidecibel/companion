import { afterEach, describe, expect, it, vi } from 'vitest';
import { mayGrabFocus } from '../platform';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const on = (width: number, ua: string, touch: number, tauri: boolean) => {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('navigator', { userAgent: ua, maxTouchPoints: touch });
  vi.stubGlobal('__TAURI_INTERNALS__', tauri ? {} : undefined);
  return mayGrabFocus();
};

describe('mayGrabFocus', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('desktop app and browser: yes', () => {
    expect(on(1280, MAC, 0, true)).toBe(true);
    expect(on(1280, MAC, 0, false)).toBe(true);
  });
  it('a wide iPad, which calls itself a Mac: no', () => expect(on(1180, MAC, 5, true)).toBe(false));
  it('a wide Android tablet: no', () => expect(on(1280, 'Mozilla/5.0 (Linux; Android 15)', 5, true)).toBe(false));
  it('a narrow window: no', () => expect(on(390, MAC, 0, false)).toBe(false));
});
