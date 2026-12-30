import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhoneHeader } from '../PhoneHeader';
import type { ConversationHighlight, SessionStatus } from '../../../types';

const T0 = 1_000_000_000_000;
const working: SessionStatus = { isRunning: true, isWaitingForInput: false, lastActivity: 0, currentActivity: 'x' };
const highlights: ConversationHighlight[] = [
  { id: 'u', type: 'user', content: 'go', timestamp: T0 },
  { id: 'a', type: 'assistant', content: '', timestamp: T0 + 1000, toolCalls: [
    { id: 't1', name: 'Read', input: { file_path: '/a.ts' }, status: 'completed' },
    { id: 't2', name: 'Bash', input: { command: 'npm test' }, status: 'running' },
  ] },
];
const base = { title: 'Paint the boathouse', serverId: 's', sessionId: 'a', onSettings: () => {} };

describe('PhoneHeader', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0 + 10_000); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('says what it does and for how long, with the labels, and ticks', () => {
    const { container } = render(<PhoneHeader {...base} status={working} highlights={highlights} agent="codex" profileLabel="Work" />);
    const line = () => container.querySelector('.phone-title-status')!.textContent;
    expect(line()).toBe('Running tests10sCodexWork');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(line()).toBe('Running tests13sCodexWork');
  });

  it('waiting: names the question; idle: only the labels, or no second line', () => {
    const ask: ConversationHighlight[] = [highlights[0], { id: 'q', type: 'assistant', content: 'Which colour?', timestamp: T0 + 2000 }];
    const { container, rerender } = render(<PhoneHeader {...base} status={{ ...working, isRunning: false, isWaitingForInput: true }} highlights={ask} />);
    expect(screen.getByText('Waiting on you: Which colour?')).toBeTruthy();
    const idle = { ...working, isRunning: false, currentActivity: undefined };
    rerender(<PhoneHeader {...base} status={idle} highlights={[]} profileLabel="Work" />);
    expect(container.querySelector('.phone-title-status')!.textContent).toBe('Work');
    rerender(<PhoneHeader {...base} status={idle} highlights={[]} />);
    expect(container.querySelector('.phone-title-status')).toBeNull();
  });

  it('a tap shows what the line has no room for; outside, Escape or another session closes it', () => {
    const { rerender } = render(<PhoneHeader {...base} status={working} highlights={highlights} auth={{ source: 'api_key', overridesLogin: true } as never} />);
    const open = () => fireEvent.click(screen.getByRole('button', { name: /Paint the boathouse/ }));
    open();
    expect(screen.getByRole('dialog').textContent).toContain('Running tests · 10s · 2 tools');
    expect(screen.getByRole('dialog').textContent).toContain('Reading a.ts');
    expect(screen.getByRole('dialog').textContent).toContain('billed to the key');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    open();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
    open();
    rerender(<PhoneHeader {...base} sessionId="b" status={working} highlights={highlights} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a sideways swipe goes to the previous session, a tap or a scroll does not', () => {
    const onSwipe = vi.fn();
    const { container } = render(<PhoneHeader {...base} status={null} onSwipe={onSwipe} />);
    const bar = container.querySelector('.session-header-mobile')!;
    const swipe = (dx: number, dy: number) => {
      fireEvent.touchStart(bar, { touches: [{ clientX: 200, clientY: 20 }] });
      fireEvent.touchEnd(bar, { changedTouches: [{ clientX: 200 + dx, clientY: 20 + dy }] });
    };
    swipe(4, 2);
    swipe(70, 90);
    expect(onSwipe).not.toHaveBeenCalled();
    swipe(-90, 5);
    expect(onSwipe).toHaveBeenCalledOnce();
  });
});
