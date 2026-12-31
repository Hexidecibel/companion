import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerSummary, SessionSummary } from '../../types';

type Snap = { serverId: string; serverName: string; state: { status: string; error?: string } };
let snaps: Snap[] = [];
let servers: { id: string; name: string; enabled?: boolean }[] = [];
const connectServer = vi.fn();
const toggleEnabled = vi.fn();
const deleteServer = vi.fn();
vi.mock('../../services/ConnectionManager', () => ({
  connectionManager: { getConnection: () => null, connectServer: (s: unknown) => connectServer(s) },
}));
vi.mock('../../hooks/useConnections', () => ({ useConnections: () => ({ snapshots: snaps }) }));
vi.mock('../../hooks/useServers', () => ({ useServers: () => ({ servers, toggleEnabled, deleteServer }) }));
vi.mock('../herald/HeraldLauncher', () => ({ HeraldLauncher: () => null }));
vi.mock('../agents/AgentsNavButton', () => ({ AgentsNavButton: ({ onClick }: { onClick: () => void }) => <button onClick={onClick}>Agents</button> }));
vi.mock('../babysit/BabysitBadge', () => ({ BabysitBadge: () => null }));
vi.mock('../NewSessionPanel', () => ({ NewSessionPanel: ({ serverName }: { serverName: string }) => <div>new session on {serverName}</div> }));
vi.mock('../NewProjectModal', () => ({ NewProjectModal: () => <div>new project</div> }));
vi.mock('../TmuxModal', () => ({ TmuxModal: ({ serverName }: { serverName: string }) => <div>tmux of {serverName}</div> }));
vi.mock('../ServerForm', () => ({ ServerForm: ({ serverId }: { serverId?: string }) => <div>form {serverId ?? 'new'}</div> }));

import { MobileDashboard } from '../MobileDashboard';
import { NOTICE_AFTER_MS } from '../mission/Servers';
import { resetMission, WithSessions } from '../../test/mission';

const session = { id: 'x', name: 'x', projectPath: '/p', status: 'idle', lastActivity: Date.now() } as SessionSummary;
const hub: Snap = { serverId: 'hub', serverName: 'Hub', state: { status: 'connected' } };
const onOpenAgents = vi.fn();
const onRemoteCapabilities = vi.fn();
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

function show(summaries = new Map<string, ServerSummary>([['hub', { sessions: [session] } as unknown as ServerSummary]])) {
  servers = snaps.map((s) => servers.find((x) => x.id === s.serverId) ?? { id: s.serverId, name: s.serverName });
  render(
    <WithSessions summaries={summaries}>
      {(list) => (
        <MobileDashboard summaries={summaries} list={list} serverNames={new Map()} offline={new Set()} onSelectSession={vi.fn()}
          onOpenFromOverview={vi.fn()} onOpenAgents={onOpenAgents} onRemoteCapabilities={onRemoteCapabilities} onSettings={vi.fn()} />
      )}
    </WithSessions>,
  );
}

describe('the phone screen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    resetMission();
    vi.clearAllMocks();
    snaps = [hub];
    servers = [];
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('everything the old list offered is there', async () => {
    show();
    click('Agents');
    expect(onOpenAgents).toHaveBeenCalled();
    click('New session or project');
    click('New session');
    expect(screen.getByText('new session on Hub')).toBeTruthy();
    click('New session or project');
    click('New project');
    expect(await screen.findByText('new project')).toBeTruthy();
    click(/^Servers \(1\)/);
    expect(screen.getByText('1 session')).toBeTruthy();
    click('Tmux sessions');
    expect(screen.getByText('tmux of Hub')).toBeTruthy();
    click('Remote access and log');
    expect(onRemoteCapabilities).toHaveBeenCalledWith('hub');
    click('Edit server');
    expect(screen.getByText('form hub')).toBeTruthy();
    click('+ Add Server');
    expect(screen.getByText('form new')).toBeTruthy();
    click('On');
    expect(toggleEnabled).toHaveBeenCalledWith('hub');
    click('Delete server');
    expect(deleteServer).not.toHaveBeenCalled();
    click('Delete');
    await vi.waitFor(() => expect(deleteServer).toHaveBeenCalledWith('hub'));
  });

  it('a server we cannot reach is named with its error, and can be tried again', () => {
    snaps = [hub, { serverId: 'mac', serverName: 'Mac', state: { status: 'error', error: 'Connection refused' } }];
    show();
    expect(screen.getByText('1 connected, 1 offline')).toBeTruthy();
    expect(screen.queryByText('Connection refused')).toBeNull();
    act(() => { vi.advanceTimersByTime(NOTICE_AFTER_MS); });
    expect(screen.getByText('Connection refused')).toBeTruthy();
    click('Reconnect');
    expect(connectServer).toHaveBeenCalledWith(expect.objectContaining({ id: 'mac', enabled: true }));
  });

  it('a server that is turned off is no alarm', () => {
    snaps = [hub, { serverId: 'mac', serverName: 'Mac', state: { status: 'disconnected' } }];
    servers = [{ id: 'mac', name: 'Mac', enabled: false }];
    show();
    act(() => { vi.advanceTimersByTime(NOTICE_AFTER_MS); });
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
    expect(screen.getByText('1 connected, 1 off')).toBeTruthy();
  });

  it('no answer yet is not "no sessions"', () => {
    show(new Map());
    expect(screen.getByLabelText('Loading sessions')).toBeTruthy();
    cleanup();
    show(new Map([['hub', { sessions: [] } as unknown as ServerSummary]]));
    expect(screen.getByText('No sessions yet.')).toBeTruthy();
    click('New session');
    expect(screen.getByText('new session on Hub')).toBeTruthy();
  });

  it('no servers: only the way to add one', () => {
    snaps = [];
    show(new Map());
    click('+ Add Server');
    expect(screen.getByText('form new')).toBeTruthy();
  });
});
