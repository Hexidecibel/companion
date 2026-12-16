import { describe, it, expect } from 'vitest';
import { reduceSwitcher, triggerModifier, SWITCHER_IDLE, type SwitcherState, type SwitcherEvent } from '../switcherKeys';
import type { KeyLike } from '../shortcutMatch';

function k(over: Partial<KeyLike>): KeyLike {
  return { key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over };
}
const ctrlTab = { type: 'keydown', e: k({ key: 'Tab', code: 'Tab', ctrlKey: true }) } as const;
const ctrlShiftTab = { type: 'keydown', e: k({ key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true }) } as const;
const ctrlUp = { type: 'keyup', e: k({ key: 'Control', code: 'ControlLeft' }) } as const;
const altBacktick = { type: 'keydown', e: k({ key: '`', code: 'Backquote', altKey: true }) } as const;
const altUp = { type: 'keyup', e: k({ key: 'Alt', code: 'AltLeft' }) } as const;

function run(events: SwitcherEvent[], length = 4) {
  let state: SwitcherState = SWITCHER_IDLE;
  const commits: (number | null)[] = [];
  const out = [];
  for (const ev of events) {
    const r = reduceSwitcher(state, ev, length);
    state = r.state;
    if (r.commit !== null) commits.push(r.commit);
    out.push(r);
  }
  return { state, commits, out };
}

describe('triggerModifier', () => {
  it('accepts Ctrl+Tab, Cmd+Tab and Alt+`', () => {
    expect(triggerModifier(ctrlTab.e)).toBe('ctrl');
    expect(triggerModifier(k({ key: 'Tab', code: 'Tab', metaKey: true }))).toBe('meta');
    expect(triggerModifier(altBacktick.e)).toBe('alt');
    // Mac: Option+` is a dead key; code still says Backquote.
    expect(triggerModifier(k({ key: 'Dead', code: 'Backquote', altKey: true }))).toBe('alt');
  });
  it('rejects plain Tab, Alt+Tab, Ctrl+Alt+` and AltGr+`', () => {
    expect(triggerModifier(k({ key: 'Tab', code: 'Tab' }))).toBeNull();
    expect(triggerModifier(k({ key: 'Tab', code: 'Tab', altKey: true }))).toBeNull();
    expect(triggerModifier(k({ code: 'Backquote', altKey: true, ctrlKey: true }))).toBeNull();
    expect(triggerModifier(k({ code: 'Backquote', altKey: true, getModifierState: (m) => m === 'AltGraph' }))).toBeNull();
  });
});

describe('reduceSwitcher', () => {
  it('quick tap toggles to the previous session without opening', () => {
    const { commits, out } = run([ctrlTab, ctrlUp]);
    expect(out[0].startTimer).toBe(true);
    expect(out[0].handled).toBe(true);
    expect(out[0].state.phase).toBe('pending');
    expect(commits).toEqual([1]);
  });
  it('hold shows the overlay after the timer, Tab cycles, release commits', () => {
    const { commits, out } = run([ctrlTab, { type: 'timer' }, ctrlTab, ctrlTab, ctrlUp]);
    expect(out[1].state.phase).toBe('open');
    expect(out[3].state.index).toBe(3);
    expect(commits).toEqual([3]);
  });
  it('a second Tab before the timer opens it right away', () => {
    const { out } = run([ctrlTab, ctrlTab]);
    expect(out[1].state).toMatchObject({ phase: 'open', index: 2 });
  });
  it('cycling wraps, Shift+Tab goes back', () => {
    const { commits } = run([ctrlTab, ctrlTab, ctrlTab, ctrlTab, ctrlUp]);
    expect(commits).toEqual([]); // wrapped to 0 = current, no switch
    expect(run([ctrlShiftTab, ctrlUp]).commits).toEqual([3]);
    expect(run([ctrlTab, ctrlTab, ctrlShiftTab, ctrlUp]).commits).toEqual([1]);
  });
  it('Escape cancels; the later modifier release does nothing', () => {
    const { commits, state, out } = run([ctrlTab, ctrlTab, { type: 'keydown', e: k({ key: 'Escape', ctrlKey: true }) }, ctrlUp]);
    expect(out[2].handled).toBe(true);
    expect(state).toEqual(SWITCHER_IDLE);
    expect(commits).toEqual([]);
  });
  it('window blur cancels', () => {
    const { commits, state } = run([ctrlTab, { type: 'timer' }, { type: 'blur' }, ctrlUp]);
    expect(state).toEqual(SWITCHER_IDLE);
    expect(commits).toEqual([]);
  });
  it('Alt+` behaves the same, released by Alt', () => {
    expect(run([altBacktick, altUp]).commits).toEqual([1]);
    expect(run([altBacktick, altBacktick, altUp]).commits).toEqual([2]);
    // Releasing the backtick key alone (Alt still down) does not commit.
    expect(run([altBacktick, { type: 'keyup', e: k({ key: '`', code: 'Backquote', altKey: true }) }]).commits).toEqual([]);
  });
  it('keyup of another key after the modifier went up commits (missed keyup)', () => {
    expect(run([ctrlTab, { type: 'keyup', e: k({ key: 'Tab', code: 'Tab' }) }]).commits).toEqual([1]);
  });
  it('click on a row commits that row', () => {
    expect(run([ctrlTab, { type: 'timer' }, { type: 'pick', index: 2 }]).commits).toEqual([2]);
  });
  it('arrows move and Enter commits', () => {
    const down = { type: 'keydown', e: k({ key: 'ArrowDown', ctrlKey: true }) } as const;
    const enter = { type: 'keydown', e: k({ key: 'Enter', ctrlKey: true }) } as const;
    expect(run([ctrlTab, down, enter]).commits).toEqual([2]);
  });
  it('does nothing with fewer than two sessions', () => {
    const { out } = run([ctrlTab], 1);
    expect(out[0].handled).toBe(false);
    expect(out[0].state).toEqual(SWITCHER_IDLE);
  });
  it('ignores unrelated keys while idle and while active', () => {
    expect(run([{ type: 'keydown', e: k({ key: 'a', code: 'KeyA', ctrlKey: true }) }]).out[0].handled).toBe(false);
    const { out } = run([ctrlTab, { type: 'keydown', e: k({ key: 'c', code: 'KeyC', ctrlKey: true }) }]);
    expect(out[1].handled).toBe(false);
    expect(out[1].state.phase).toBe('pending');
  });
});
