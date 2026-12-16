import { useEffect, useRef } from 'react';
import { findShortcut, shortcutLabel } from '../utils/shortcutMatch';
import { markKeyMatched } from '../utils/keyCheck';

export interface KeyboardShortcut {
  key: string;
  /** `ctrl` and `meta` both mean "Mod": Ctrl OR Cmd, on every platform. */
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
  shift?: boolean;
  handler: () => void;
}

function isInputFocused(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (el as HTMLElement).isContentEditable;
}

export function useKeyboardShortcuts(shortcuts: KeyboardShortcut[]) {
  const shortcutsRef = useRef(shortcuts);
  shortcutsRef.current = shortcuts;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const shortcut = findShortcut(shortcutsRef.current, e, isInputFocused());
      if (!shortcut) return;
      e.preventDefault();
      markKeyMatched(e, shortcutLabel(shortcut));
      shortcut.handler();
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);
}
