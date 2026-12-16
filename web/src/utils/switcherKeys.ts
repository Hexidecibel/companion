/**
 * Key state machine for the MRU session switcher (pure; SessionSwitcher wires
 * it to window key events and a timer).
 *
 *   Ctrl+Tab / Cmd+Tab / Alt+`   start (highlight the previous session), or step down
 *   + Shift                      step up
 *   release the held modifier    switch to the highlighted session
 *   Esc / window blur            cancel
 *
 * A quick tap (released before the reveal timer) toggles to the previous
 * session without ever showing the overlay ('pending' is invisible).
 */
import { isAltGraph, type KeyLike } from './shortcutMatch';
import { stepIndex } from './sessionMru';

export type HeldModifier = 'ctrl' | 'meta' | 'alt';

export interface SwitcherState {
  phase: 'idle' | 'pending' | 'open';
  index: number;
  held: HeldModifier | null;
}

export const SWITCHER_IDLE: SwitcherState = { phase: 'idle', index: 0, held: null };

/** Hold this long before the overlay shows (a quicker tap just toggles). */
export const SWITCHER_REVEAL_MS = 150;

export type SwitcherEvent =
  | { type: 'keydown'; e: KeyLike }
  | { type: 'keyup'; e: KeyLike }
  | { type: 'timer' }
  | { type: 'blur' }
  | { type: 'pick'; index: number };

export interface SwitcherResult {
  state: SwitcherState;
  /** The event belongs to the switcher: preventDefault + stopPropagation. */
  handled: boolean;
  /** Switch to this list index (never 0, the current session). */
  commit: number | null;
  /** Start the reveal timer (fires a 'timer' event). */
  startTimer: boolean;
}

const MOD_KEY_NAMES: Record<HeldModifier, string[]> = {
  ctrl: ['Control'],
  meta: ['Meta', 'OS'],
  alt: ['Alt', 'AltGraph'],
};

/** Which modifier a trigger chord holds, or null when `e` is not a trigger. */
export function triggerModifier(e: KeyLike): HeldModifier | null {
  if (e.code === 'Tab' || e.key === 'Tab') {
    if (e.altKey) return null;
    if (e.ctrlKey) return 'ctrl';
    if (e.metaKey) return 'meta';
    return null;
  }
  if (e.code === 'Backquote') {
    if (!e.altKey || e.ctrlKey || e.metaKey || isAltGraph(e)) return null;
    return 'alt';
  }
  return null;
}

function heldDown(held: HeldModifier, e: KeyLike): boolean {
  if (held === 'ctrl') return e.ctrlKey;
  if (held === 'meta') return e.metaKey;
  return e.altKey;
}

function result(state: SwitcherState, handled: boolean, commit: number | null = null, startTimer = false): SwitcherResult {
  return { state, handled, commit, startTimer };
}

function commitResult(index: number): SwitcherResult {
  return result(SWITCHER_IDLE, true, index > 0 ? index : null);
}

export function reduceSwitcher(state: SwitcherState, event: SwitcherEvent, length: number): SwitcherResult {
  const active = state.phase !== 'idle';

  switch (event.type) {
    case 'timer':
      return state.phase === 'pending' ? result({ ...state, phase: 'open' }, false) : result(state, false);
    case 'blur':
      return result(SWITCHER_IDLE, active);
    case 'pick':
      return commitResult(event.index);
    case 'keyup': {
      if (!active || !state.held) return result(state, false);
      const e = event.e;
      if (MOD_KEY_NAMES[state.held].includes(e.key) || !heldDown(state.held, e)) {
        return commitResult(state.index);
      }
      return result(state, false);
    }
    case 'keydown': {
      const e = event.e;
      const mod = triggerModifier(e);
      if (!active) {
        if (!mod || length < 2) return result(state, false);
        const index = e.shiftKey ? length - 1 : 1;
        return result({ phase: 'pending', index, held: mod }, true, null, true);
      }
      if (mod) {
        return result({ ...state, phase: 'open', index: stepIndex(state.index, e.shiftKey ? -1 : 1, length) }, true);
      }
      if (e.key === 'Escape') return result(SWITCHER_IDLE, true);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        return result({ ...state, phase: 'open', index: stepIndex(state.index, e.key === 'ArrowDown' ? 1 : -1, length) }, true);
      }
      if (e.key === 'Enter') return commitResult(state.index);
      // The held modifier itself repeating, or anything else: leave it alone.
      if (state.held && MOD_KEY_NAMES[state.held].includes(e.key)) return result(state, true);
      return result(state, false);
    }
  }
}
