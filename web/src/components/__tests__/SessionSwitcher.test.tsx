import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { SessionSwitcher, type SwitcherItem } from '../SessionSwitcher';

const items: SwitcherItem[] = ['cur', 'prev', 'older'].map((id) => ({
  serverId: 's', sessionId: id, name: `Session ${id}`, serverName: 'box', status: 'idle', connected: true,
}));

function key(type: 'keydown' | 'keyup', init: KeyboardEventInit, target: EventTarget = window) {
  const e = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(e); });
  return e;
}

describe('SessionSwitcher', () => {
  afterEach(() => vi.useRealTimers());

  it('quick Ctrl+Tab tap switches to the previous session without showing the list', () => {
    vi.useFakeTimers();
    const onSwitch = vi.fn();
    render(<SessionSwitcher items={items} onSwitch={onSwitch} />);
    const down = key('keydown', { key: 'Tab', code: 'Tab', ctrlKey: true });
    expect(down.defaultPrevented).toBe(true);
    key('keyup', { key: 'Control', code: 'ControlLeft' });
    act(() => { vi.advanceTimersByTime(500); });
    expect(onSwitch).toHaveBeenCalledWith(items[1]);
    expect(screen.queryByText('Recent sessions')).toBeNull();
  });

  it('holding shows the list; Alt+` cycles from a focused textarea; release commits', () => {
    vi.useFakeTimers();
    const onSwitch = vi.fn();
    render(<><textarea data-testid="ta" /><SessionSwitcher items={items} onSwitch={onSwitch} /></>);
    const ta = screen.getByTestId('ta');
    ta.focus();
    key('keydown', { key: '`', code: 'Backquote', altKey: true }, ta);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByText('Recent sessions')).toBeTruthy();
    key('keydown', { key: '`', code: 'Backquote', altKey: true }, ta);
    key('keyup', { key: 'Alt', code: 'AltLeft' }, ta);
    expect(onSwitch).toHaveBeenCalledWith(items[2]);
    expect(screen.queryByText('Recent sessions')).toBeNull();
  });

  it('Escape cancels and a row click switches', () => {
    vi.useFakeTimers();
    const onSwitch = vi.fn();
    render(<SessionSwitcher items={items} onSwitch={onSwitch} />);
    key('keydown', { key: 'Tab', code: 'Tab', metaKey: true });
    act(() => { vi.advanceTimersByTime(200); });
    key('keydown', { key: 'Escape', metaKey: true });
    key('keyup', { key: 'Meta', code: 'MetaLeft' });
    expect(onSwitch).not.toHaveBeenCalled();

    key('keydown', { key: 'Tab', code: 'Tab', metaKey: true });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.click(screen.getByText('Session older'));
    expect(onSwitch).toHaveBeenCalledWith(items[2]);
  });
});
