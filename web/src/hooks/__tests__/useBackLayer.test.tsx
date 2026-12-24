import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { BACK_LEVEL, backLayerCount, handleBackPress, resetBackStack } from '../../services/backStack';
import { BackLevelContext, useBackLayer } from '../useBackLayer';
import { BackExitHint } from '../../components/BackExitHint';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ContextMenu } from '../../components/ContextMenu';
import { HeaderOverflowMenu } from '../../components/HeaderOverflowMenu';

const leave = vi.fn();
const press = () => act(() => handleBackPress(leave));
/** Several presses inside one act: nothing but backStack itself may commit between them. */
const mash = (n: number) => act(() => { for (let i = 0; i < n; i++) handleBackPress(leave); });

beforeEach(() => { resetBackStack(); leave.mockReset(); });
afterEach(cleanup);

function Terminal({ onClose }: { onClose: () => void }) {
  useBackLayer(true, onClose);
  return <button onClick={onClose}>close terminal</button>;
}

function Session({ onBack, terminal }: { onBack: () => void; terminal: boolean }) {
  const [open, setOpen] = useState(terminal);
  return (
    <div>
      session
      <button onClick={() => setOpen(true)}>terminal</button>
      <button onClick={onBack}>back</button>
      {open && <Terminal onClose={() => setOpen(false)} />}
    </div>
  );
}

function Screens({ terminal = false }: { terminal?: boolean }) {
  const [session, setSession] = useState(true);
  useBackLayer(session, () => setSession(false), BACK_LEVEL.session);
  return session ? (
    <BackLevelContext.Provider value={BACK_LEVEL.inSession}>
      <Session terminal={terminal} onBack={() => setSession(false)} />
    </BackLevelContext.Provider>
  ) : <div>list</div>;
}

describe('useBackLayer', () => {
  it('terminal, then conversation, then list, even when the presses arrive back to back', () => {
    render(<StrictMode><Screens terminal /></StrictMode>);
    press();
    expect(screen.queryByText('close terminal')).toBeNull();
    expect(screen.getByText('session')).toBeInTheDocument();
    press();
    expect(screen.getByText('list')).toBeInTheDocument();
  });

  it('a burst closes one layer per press and stops at the list', () => {
    render(<Screens terminal />);
    mash(8);
    expect(screen.getByText('list')).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
  });

  it('closing on screen leaves nothing behind', () => {
    render(<Screens terminal />);
    act(() => screen.getByText('close terminal').click());
    expect(backLayerCount()).toBe(1);
    act(() => screen.getByText('back').click());
    expect(backLayerCount()).toBe(0);
  });

  it('calls the latest close', () => {
    const first = vi.fn();
    const second = vi.fn();
    function L({ close }: { close: () => void }) { useBackLayer(true, close); return null; }
    const r = render(<L close={first} />);
    r.rerender(<L close={second} />);
    press();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('shared components', () => {
  it('a context menu and an overflow menu close on back', () => {
    const onClose = vi.fn();
    const r = render(<ContextMenu items={[{ label: 'Rename', onClick: () => {} }]} position={{ x: 0, y: 0 }} onClose={onClose} />);
    press();
    expect(onClose).toHaveBeenCalledTimes(1);
    r.unmount();
    render(<HeaderOverflowMenu label="Tools" items={[{ label: 'Files', onClick: () => {} }]} />);
    act(() => screen.getByRole('button', { name: 'Tools' }).click());
    expect(screen.getByRole('menu')).toBeInTheDocument();
    press();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a busy confirm dialog stays, and the app does not exit', () => {
    const onClose = vi.fn();
    render(<ConfirmDialog title="Remove?" message="" confirmLabel="Remove" onConfirm={() => new Promise(() => {})} onClose={onClose} />);
    act(() => screen.getByRole('button', { name: 'Remove' }).click());
    mash(4);
    expect(onClose).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
  });

  it('the exit hint shows at the root', () => {
    render(<BackExitHint />);
    expect(screen.queryByRole('status')).toBeNull();
    press();
    expect(screen.getByRole('status')).toHaveTextContent('Press back again to exit');
  });
});
