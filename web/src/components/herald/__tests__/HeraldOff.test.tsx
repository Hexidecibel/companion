/** Herald is optional: off = no button, and Settings is where it is turned on. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const ui = { off: true, hostId: 'a', setHostId: vi.fn(), toggle: vi.fn(), panelOpen: false, screenOpen: false };
vi.mock('../../../context/HeraldContext', () => ({
  useHeraldUi: () => ui,
  useHeraldData: () => ({ unheardCount: 0, unheardBlocked: 0, displayName: 'Herald', presence: 'idle' }),
  useHeraldVoiceCtx: () => ({ supported: false, speaking: false }),
  useHeraldVoiceInputCtx: () => ({ handsFreeActive: false }),
}));

import { HeraldLauncher } from '../HeraldLauncher';
import { HeraldSettings } from '../HeraldSettings';
import { eventBus } from '../../../utils/eventBus';

afterEach(cleanup);

describe('Herald off', () => {
  it('has no button anywhere until it is on', () => {
    ui.off = true;
    const { rerender } = render(<HeraldLauncher variant="mobile" />);
    expect(screen.queryByRole('button')).toBeNull();
    ui.off = false;
    rerender(<HeraldLauncher variant="mobile" />);
    expect(screen.getByRole('button', { name: 'Herald' })).toBeTruthy();
  });

  it('is set up from Settings, straight at its step', () => {
    ui.off = true;
    const opened = vi.fn();
    const stop = eventBus.on('open-setup', opened);
    render(<HeraldSettings servers={[{ serverId: 'a', serverName: 'Desk' }, { serverId: 'b', serverName: 'Mac' }]} />);
    expect(screen.getByText('Off')).toBeTruthy();
    screen.getAllByRole('button', { name: 'Set up' })[0].click();
    expect(opened).toHaveBeenCalledWith({ serverId: 'a', step: 'herald' });
    screen.getByRole('button', { name: 'Use on this device' }).click();
    expect(ui.setHostId).toHaveBeenCalledWith('b');
    stop();
  });
});
