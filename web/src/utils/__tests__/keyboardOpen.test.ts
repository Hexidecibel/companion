import { describe, expect, it } from 'vitest';
import { createKeyboardWatch } from '../keyboardOpen';

const v = (height: number, editing = false, width = 390) => ({ width, height, editing });

describe('createKeyboardWatch', () => {
  it('opens when the page shrinks under a focused field, and closes when it grows, focus or not', () => {
    const k = createKeyboardWatch(v(800));
    k.focus(v(800, true));
    expect(k.isOpen()).toBe(false);
    k.resize(v(480, true));
    expect(k.isOpen()).toBe(true);
    // Android's back button: the field keeps the focus.
    k.resize(v(800, true));
    expect(k.isOpen()).toBe(false);
    // Tapped again.
    k.resize(v(480, true));
    expect(k.isOpen()).toBe(true);
  });

  it('a hardware keyboard: focus and at most a suggestion strip', () => {
    const k = createKeyboardWatch(v(800));
    k.focus(v(800, true));
    k.resize(v(745, true));
    k.settle(v(745, true));
    expect(k.isOpen()).toBe(false);
  });

  it('the address bar of a browser comes and goes', () => {
    const k = createKeyboardWatch(v(700));
    for (const h of [756, 700, 756]) {
      k.resize(v(h));
      expect(k.isOpen()).toBe(false);
    }
    // The keyboard still counts from the tallest height, and closes to the shorter one.
    k.resize(v(420, true));
    expect(k.isOpen()).toBe(true);
    k.resize(v(700, true));
    expect(k.isOpen()).toBe(false);
  });

  it('split screen: smaller without a field, then a keyboard in the smaller half', () => {
    const k = createKeyboardWatch(v(800));
    k.resize(v(500));
    expect(k.isOpen()).toBe(false);
    k.settle(v(500));
    k.focus(v(500, true));
    expect(k.isOpen()).toBe(false);
    k.resize(v(300, true));
    expect(k.isOpen()).toBe(true);
    k.resize(v(500, true));
    expect(k.isOpen()).toBe(false);
  });

  it('rotation: starts over, also with the keyboard open', () => {
    const k = createKeyboardWatch(v(800));
    k.resize(v(480, true));
    k.resize(v(200, true, 700));
    expect(k.isOpen()).toBe(false);
    k.resize(v(360, true, 700));
    k.resize(v(180, true, 700));
    expect(k.isOpen()).toBe(true);
  });

  it('Send takes the focus for a moment: stays open until the page has settled', () => {
    const k = createKeyboardWatch(v(800));
    k.resize(v(480, true));
    k.focus(v(480));
    expect(k.isOpen()).toBe(true);
    k.focus(v(480, true));
    k.settle(v(480, true));
    expect(k.isOpen()).toBe(true);
    // Nothing to type in and still small: not a keyboard after all.
    k.settle(v(480));
    expect(k.isOpen()).toBe(false);
  });
});
