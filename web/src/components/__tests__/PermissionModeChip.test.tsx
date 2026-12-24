import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionModeResponse, PermissionModeState } from '../../types/permissionMode';

type Resp = { success: boolean; payload?: unknown; error?: string };
let handler: (type: string, payload: unknown) => Resp | Promise<Resp>;
const calls: Array<{ type: string; payload: unknown }> = [];
const listeners = new Set<(m: { type: string; payload?: unknown }) => void>();
const conn = {
  isConnected: () => true,
  onMessage: (h: (m: { type: string; payload?: unknown }) => void) => {
    listeners.add(h);
    return () => listeners.delete(h);
  },
  sendRequest: async (type: string, payload?: unknown) => {
    calls.push({ type, payload });
    return handler(type, payload);
  },
};
vi.mock('../../services/ConnectionManager', () => ({ connectionManager: { getConnection: () => conn } }));

import { PermissionModeChip } from '../PermissionModeChip';

const auto: PermissionModeState = { mode: 'auto', source: 'pane' };
const plan: PermissionModeState = { mode: 'plan', source: 'pane' };
const response: PermissionModeResponse = {
  current: auto,
  options: [
    { mode: 'bypassPermissions', unavailable: 'This chat was not started with bypass' },
    { mode: 'auto' },
    { mode: 'acceptEdits' },
    { mode: 'plan' },
    { mode: 'manual' },
  ],
  canSwitch: true,
};
const emit = (sessionId: string, state: PermissionModeState | null) =>
  act(() => listeners.forEach((l) => l({ type: 'session_permission_mode', payload: { sessionId, state } })));

let setReply: () => Resp | Promise<Resp>;
beforeEach(() => {
  calls.length = 0;
  listeners.clear();
  setReply = () => ({ success: true, payload: { outcome: 'applied', state: plan } });
  handler = (type) => (type === 'get_permission_mode' ? { success: true, payload: response } : setReply());
});

const chip = () => screen.getByRole('button', { name: /^Permission mode:/ });
const open = async () => {
  await act(async () => fireEvent.click(chip()));
};
const pick = (name: RegExp) => act(async () => fireEvent.click(screen.getByRole('button', { name })));

describe('PermissionModeChip', () => {
  it('older daemon: hidden, asks nothing', () => {
    render(<PermissionModeChip serverId="s" sessionId="a" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('follows the event of its own session', () => {
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    expect(chip().textContent).toBe('Auto');
    emit('b', plan);
    expect(chip().textContent).toBe('Auto');
    emit('a', plan);
    expect(chip().textContent).toBe('Plan');
  });

  it('compact: a short text, the full name for assistive tech', () => {
    render(<PermissionModeChip serverId="s" sessionId="a" mode={{ mode: 'acceptEdits', source: 'pane' }} compact />);
    expect(chip().textContent).toBe('Edits');
    expect(chip().getAttribute('aria-label')).toMatch(/Accept edits/);
  });

  it('shows an unavailable mode disabled, with the reason', async () => {
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    await open();
    expect(screen.getByRole('button', { name: /^Bypass/ })).toBeDisabled();
    expect(screen.getByText('This chat was not started with bypass')).toBeTruthy();
  });

  it('is never optimistic: pending until the daemon answers, then its state', async () => {
    let reply!: (r: Resp) => void;
    setReply = () => new Promise<Resp>((r) => (reply = r));
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    await open();
    await pick(/^Plan/);
    expect(calls[calls.length - 1]).toEqual({ type: 'set_session_permission_mode', payload: { sessionId: 'a', mode: 'plan' } });
    expect(chip().textContent).toBe('Auto');
    expect(screen.getByText('Switching...')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Accept edits/ })).toBeDisabled();
    await act(async () => reply({ success: true, payload: { outcome: 'applied', state: plan } }));
    expect(chip().textContent).toBe('Plan');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('refused: the message of the daemon, and the mode really showing', async () => {
    setReply = () => ({
      success: true,
      payload: { outcome: 'not_applied', reason: 'not_verified', message: 'Stopped at manual', state: { mode: 'manual', source: 'pane' } },
    });
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    await open();
    await pick(/^Plan/);
    expect(screen.getByRole('status').textContent).toBe('Stopped at manual');
    expect(chip().textContent).toBe('Ask first');
  });

  it('closed while switching: a refusal opens it again', async () => {
    let reply!: (r: Resp) => void;
    setReply = () => new Promise<Resp>((r) => (reply = r));
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    await open();
    await pick(/^Plan/);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => reply({ success: true, payload: { outcome: 'refused', reason: 'busy', state: auto } }));
    expect(screen.getByRole('status').textContent).toMatch(/working/);
  });

  it('no answer: asks for the real mode again', async () => {
    setReply = () => Promise.reject(new Error('Request timeout'));
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    await open();
    handler = (type) =>
      type === 'get_permission_mode' ? { success: true, payload: { ...response, current: plan } } : setReply();
    await pick(/^Accept edits/);
    expect(screen.getByRole('status').textContent).toMatch(/Request timeout/);
    expect(chip().textContent).toBe('Plan');
  });

  it('shows the daemon note in a chat that can switch (plan in a chat started with bypass)', async () => {
    const note = 'In this chat plan mode does not ask before most edits or commands.';
    handler = () => ({ success: true, payload: { ...response, note } });
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    await open();
    expect(screen.getByText(note)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Plan/ })).not.toBeDisabled();
  });

  it('cannot switch: read-only with the note', async () => {
    handler = () => ({ success: true, payload: { ...response, canSwitch: false, note: 'Set at launch' } });
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    await open();
    expect(screen.getByRole('button', { name: /^Plan/ })).toBeDisabled();
    expect(screen.getByText('Set at launch')).toBeTruthy();
  });

  it('hides when the daemon does not know the request', async () => {
    handler = () => ({ success: false, error: 'Unknown message type: get_permission_mode' });
    render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    await open();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('switching chats drops the old state and sheet', async () => {
    const { rerender } = render(<PermissionModeChip serverId="s" sessionId="a" mode={auto} />);
    emit('a', plan);
    await open();
    rerender(<PermissionModeChip serverId="s" sessionId="b" mode={auto} />);
    expect(chip().textContent).toBe('Auto');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
