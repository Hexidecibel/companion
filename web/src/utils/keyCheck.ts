/**
 * "Key check" readout for the shortcut help overlay: the last keydown as the
 * app saw it, and which shortcut (if any) took it. Lets a user with a remapped
 * keyboard see why a hotkey does not fire (OS ate it, wrong modifier, AltGr).
 *
 * Recording only runs while something subscribes (the help overlay open). A
 * capture-phase window listener records the event first; shortcut handlers
 * then call markKeyMatched(e, label) for the same event.
 */
import { isAltGraph } from './shortcutMatch';

export interface KeyCheckEntry {
  key: string;
  code: string;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  shift: boolean;
  altGraph: boolean;
  matched: string | null;
}

type Listener = (entry: KeyCheckEntry) => void;

let last: { event: KeyboardEvent; entry: KeyCheckEntry } | null = null;
const listeners = new Set<Listener>();

function emit(entry: KeyCheckEntry) {
  for (const l of listeners) l(entry);
}

function onKeyDown(e: KeyboardEvent) {
  // Already recorded by markKeyMatched (a handler that ran before this listener).
  if (last?.event === e) return;
  const entry: KeyCheckEntry = {
    key: e.key,
    code: e.code,
    ctrl: e.ctrlKey,
    alt: e.altKey,
    meta: e.metaKey,
    shift: e.shiftKey,
    altGraph: isAltGraph(e),
    matched: null,
  };
  last = { event: e, entry };
  emit(entry);
}

export function markKeyMatched(e: KeyboardEvent, label: string): void {
  if (listeners.size === 0) return;
  if (last?.event !== e) onKeyDown(e);
  if (!last) return;
  last.entry = { ...last.entry, matched: label };
  emit(last.entry);
}

export function subscribeKeyCheck(listener: Listener): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown, true);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('keydown', onKeyDown, true);
      last = null;
    }
  };
}

/** Human readout: "Ctrl+Alt+1 (key "1", code Digit1)". */
export function describeKeyCheck(entry: KeyCheckEntry): string {
  const mods: string[] = [];
  if (entry.ctrl) mods.push('Ctrl');
  if (entry.meta) mods.push('Meta');
  if (entry.alt) mods.push('Alt');
  if (entry.shift) mods.push('Shift');
  if (entry.altGraph) mods.push('AltGr');
  return `${mods.length ? mods.join('+') + ' + ' : ''}key "${entry.key}", code ${entry.code || '(none)'}`;
}
