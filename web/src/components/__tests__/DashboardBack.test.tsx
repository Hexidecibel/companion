/** Back navigation on a phone: the Android layer stack, and the history handling everywhere else. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const onBackButtonPress = vi.fn();
vi.mock('@tauri-apps/api/app', () => ({ onBackButtonPress: (...a: unknown[]) => onBackButtonPress(...a) }));
vi.mock('../../services/push', () => ({ initPush: vi.fn(), registerWithAllServers: vi.fn() }));
vi.mock('../herald/HeraldPanel', () => ({ HeraldPanel: () => null }));
vi.mock('../../context/HeraldContext', () => ({
  useHeraldUi: () => ({ screenOpen: false, panelOpen: false, hostId: 'srv', close: () => {}, open: () => {} }),
}));
vi.mock('../MobileDashboard', () => ({
  MobileDashboard: ({ hidden, onSelectSession }: { hidden: boolean; onSelectSession: (s: string, id: string) => void }) => (
    <div>{hidden ? 'covered' : 'list'}<button onClick={() => onSelectSession('srv', 's1')}>open s1</button></div>
  ),
}));
vi.mock('../SessionView', async () => {
  const { useBackLayer } = await import('../../hooks/useBackLayer');
  const { useEffect, useState } = await import('react');
  const { eventBus } = await import('../../utils/eventBus');
  return {
    SessionView: ({ sessionId, onToggleSidebar }: { sessionId: string; onToggleSidebar: () => void }) => {
      const [terminal, setTerminal] = useState(false);
      useBackLayer(terminal, () => setTerminal(false));
      useEffect(() => {
        document.body.dataset.overlay = terminal ? 'true' : '';
        return eventBus.on('close-overlay', () => setTerminal(false));
      }, [terminal]);
      return (
        <div>conversation {sessionId}{terminal && ' terminal'}
          <button onClick={() => setTerminal(true)}>open terminal</button>
          <button onClick={onToggleSidebar}>on-screen back</button>
        </div>
      );
    },
  };
});

import { ConnectionProvider } from '../../context/ConnectionContext';
import { Dashboard } from '../Dashboard';
import { eventBus } from '../../utils/eventBus';
import { resetBackStack, startNativeBack } from '../../services/backStack';
import { setNativeEnv } from '../../test/nativeEnv';

const tap = (name: string) => act(() => screen.getByRole('button', { name }).click());
const text = () => document.body.textContent ?? '';
const popstate = () => act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });

beforeEach(() => {
  resetBackStack();
  onBackButtonPress.mockReset().mockResolvedValue({});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  Object.defineProperty(window, 'innerWidth', { value: 400, configurable: true });
  window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} })) as never;
  history.replaceState({ screen: 'dashboard', base: true }, '');
});
afterEach(() => { cleanup(); setNativeEnv('browser'); document.body.dataset.overlay = ''; vi.restoreAllMocks(); });

describe('Android app', () => {
  let press: () => void;
  beforeEach(async () => {
    setNativeEnv('android');
    await startNativeBack();
    press = () => act(() => onBackButtonPress.mock.calls[0][0]({ canGoBack: true }));
  });

  it('terminal, conversation, list; a popstate in between closes nothing', () => {
    render(<ConnectionProvider><Dashboard /></ConnectionProvider>);
    tap('open s1');
    tap('open terminal');
    press();
    expect(text()).toContain('conversation s1');
    expect(text()).not.toMatch(/s1 terminal/);
    popstate();
    expect(text()).toContain('conversation s1');
    press();
    expect(text()).toContain('list');
  });

  it('the on-screen back closes one layer and its popstate no second one', async () => {
    render(<ConnectionProvider><Dashboard /></ConnectionProvider>);
    tap('open s1');
    press();
    tap('open s1');
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }));
    tap('on-screen back');
    expect(text()).toContain('list');
    tap('open s1');
    await act(async () => { await Promise.race([popped, new Promise((r) => setTimeout(r, 200))]); });
    expect(text()).toContain('conversation s1');
  });

  it('a session opened by Herald "show me" goes back to the list', async () => {
    render(<ConnectionProvider><Dashboard /></ConnectionProvider>);
    act(() => eventBus.emit('herald-show-session', { serverId: 'srv', sessionId: 's9', pending: false }));
    await waitFor(() => expect(text()).toContain('conversation s9'));
    press();
    expect(text()).toContain('list');
  });
});

describe('browser: the history handling is unchanged', () => {
  it('popstate closes the overlay, then the session, re-pushing an entry each time', () => {
    render(<ConnectionProvider><Dashboard /></ConnectionProvider>);
    tap('open s1');
    tap('open terminal');
    const push = vi.spyOn(history, 'pushState');
    popstate();
    expect(text()).toContain('conversation s1');
    expect(push).toHaveBeenLastCalledWith({ session: true }, '');
    popstate();
    expect(text()).toContain('list');
    expect(push).toHaveBeenLastCalledWith({ base: true }, '');
    popstate();
    expect(push).toHaveBeenCalledTimes(3);
  });
});
