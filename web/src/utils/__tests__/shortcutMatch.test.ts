import { describe, it, expect } from 'vitest';
import { findShortcut, primaryModifier, type KeyLike } from '../shortcutMatch';

function ev(over: Partial<KeyLike>): KeyLike {
  return { key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over };
}

const shortcuts = [
  { key: '[', meta: true, alt: true, shift: true, id: 'prev-all' },
  { key: '[', meta: true, alt: true, id: 'prev' },
  { key: ']', id: 'next-waiting-plain' },
  { key: '1', meta: true, alt: true, id: 'jump1' },
  { key: 'j', id: 'j' },
  { key: '?', id: 'help' },
];

describe('primaryModifier', () => {
  it('accepts Ctrl or Cmd on every platform', () => {
    expect(primaryModifier(ev({ ctrlKey: true }))).toBe(true);
    expect(primaryModifier(ev({ metaKey: true }))).toBe(true);
    expect(primaryModifier(ev({}))).toBe(false);
  });
  it('ignores AltGr (reported as Ctrl+Alt on Windows)', () => {
    expect(primaryModifier(ev({ ctrlKey: true, altKey: true, getModifierState: (k) => k === 'AltGraph' }))).toBe(false);
  });
});

describe('findShortcut', () => {
  it('matches Cmd+Option+1 on a Mac (Option changes e.key)', () => {
    const e = ev({ key: '¡', code: 'Digit1', metaKey: true, altKey: true });
    expect(findShortcut(shortcuts, e, false)?.id).toBe('jump1');
  });
  it('matches Ctrl+Option+1 on a Mac (Cmd/Ctrl remapped)', () => {
    const e = ev({ key: '¡', code: 'Digit1', ctrlKey: true, altKey: true });
    expect(findShortcut(shortcuts, e, false)?.id).toBe('jump1');
  });
  it('matches Ctrl+Alt+1 on a PC, also with an input focused', () => {
    const e = ev({ key: '1', code: 'Digit1', ctrlKey: true, altKey: true });
    expect(findShortcut(shortcuts, e, true)?.id).toBe('jump1');
  });
  it('matches Win+Alt+1 too (meta on PC)', () => {
    const e = ev({ key: '1', code: 'Digit1', metaKey: true, altKey: true });
    expect(findShortcut(shortcuts, e, false)?.id).toBe('jump1');
  });
  it('requires Alt for Mod+Alt shortcuts', () => {
    expect(findShortcut(shortcuts, ev({ key: '1', code: 'Digit1', ctrlKey: true }), false)).toBeNull();
  });
  it('matches brackets by code', () => {
    const e = ev({ key: '“', code: 'BracketLeft', metaKey: true, altKey: true });
    expect(findShortcut(shortcuts, e, false)?.id).toBe('prev');
    expect(findShortcut(shortcuts, { ...e, shiftKey: true }, false)?.id).toBe('prev-all');
  });
  it('plain-key shortcuts never fire with Ctrl or Cmd held', () => {
    expect(findShortcut(shortcuts, ev({ key: 'j', code: 'KeyJ', ctrlKey: true }), false)).toBeNull();
    expect(findShortcut(shortcuts, ev({ key: 'j', code: 'KeyJ', metaKey: true }), false)).toBeNull();
    expect(findShortcut(shortcuts, ev({ key: ']', code: 'BracketRight', metaKey: true }), false)).toBeNull();
    expect(findShortcut(shortcuts, ev({ key: 'j', code: 'KeyJ' }), false)?.id).toBe('j');
  });
  it('plain-key shortcuts skip a focused input', () => {
    expect(findShortcut(shortcuts, ev({ key: 'j', code: 'KeyJ' }), true)).toBeNull();
  });
  it('AltGr+9 (German "]") does not fire anything', () => {
    const e = ev({ key: ']', code: 'Digit9', ctrlKey: true, altKey: true, getModifierState: (k) => k === 'AltGraph' });
    expect(findShortcut(shortcuts, e, false)).toBeNull();
  });
  it('? matches by key', () => {
    expect(findShortcut(shortcuts, ev({ key: '?', code: 'Slash', shiftKey: true }), false)?.id).toBe('help');
  });
});
