/**
 * Pure keyboard-shortcut matching (used by useKeyboardShortcuts and the
 * session switcher). The "Mod" key is Ctrl OR Cmd on every platform: people
 * swap Cmd/Ctrl on Macs, and a Meta-only / Ctrl-only rule silently broke the
 * session hotkeys for them. Keys are matched on `e.code` as well as `e.key`,
 * because Option / AltGr change `e.key` (Option+1 is "¡").
 */

export type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & {
  getModifierState?: (key: string) => boolean;
};

export interface ShortcutSpec {
  key: string;
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
  shift?: boolean;
}

/** AltGr types characters ({ [ ] @ on many layouts); Windows reports it as Ctrl+Alt. */
export function isAltGraph(e: KeyLike): boolean {
  return !!e.getModifierState?.('AltGraph');
}

/** Ctrl or Cmd held (not AltGr). */
export function primaryModifier(e: KeyLike): boolean {
  if (isAltGraph(e)) return false;
  return e.ctrlKey || e.metaKey;
}

export function keyMatches(shortcutKey: string, e: KeyLike): boolean {
  const k = shortcutKey.toLowerCase();
  const code = (e.code || '').toLowerCase();
  return (e.key || '').toLowerCase() === k
    || code === k
    || code === `key${k}`
    || code === `digit${k}`
    || (k === '[' && code === 'bracketleft')
    || (k === ']' && code === 'bracketright');
}

export function shortcutMatches(s: ShortcutSpec, e: KeyLike, inputFocused: boolean): boolean {
  if (!keyMatches(s.key, e)) return false;
  const wantsModifier = !!(s.ctrl || s.meta);
  const modifierPressed = primaryModifier(e);
  if (wantsModifier !== modifierPressed) return false;
  if (s.shift && !e.shiftKey) return false;
  if (!!s.alt !== e.altKey) return false;
  // Plain-key shortcuts never fire while typing.
  if (!wantsModifier && inputFocused) return false;
  return true;
}

/** First matching shortcut (list order matters: Shift variants first). */
export function findShortcut<T extends ShortcutSpec>(shortcuts: readonly T[], e: KeyLike, inputFocused: boolean): T | null {
  for (const s of shortcuts) {
    if (shortcutMatches(s, e, inputFocused)) return s;
  }
  return null;
}

/** "Mod+Alt+Shift+1" style label for a shortcut (key check readout). */
export function shortcutLabel(s: ShortcutSpec): string {
  const parts: string[] = [];
  if (s.ctrl || s.meta) parts.push('Mod');
  if (s.alt) parts.push('Alt');
  if (s.shift) parts.push('Shift');
  parts.push(s.key);
  return parts.join('+');
}
