import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { ServerSummary, SessionSummary } from '../../types';

const sendRequest = vi.fn();
const deleteServer = vi.fn();
const snap = { serverId: 'srv', serverName: 'Hub', state: { status: 'connected' } };

vi.mock('../../services/ConnectionManager', () => ({
  connectionManager: {
    getConnection: () => ({ isConnected: () => true, sendRequest, reconnect: vi.fn() }),
    onChange: () => () => undefined,
    getSnapshots: () => [],
  },
}));
vi.mock('../../hooks/useConnections', () => ({ useConnections: () => ({ snapshots: [snap] }) }));
vi.mock('../../hooks/useServers', () => ({
  useServers: () => ({
    getServer: () => ({ id: 'srv', name: 'Hub', host: 'h', enabled: true }),
    toggleEnabled: vi.fn(),
    deleteServer,
  }),
}));
vi.mock('../../hooks/useConnectionHealth', () => ({ useConnectionHealth: () => [] }));
vi.mock('../../hooks/useSessionBell', async (orig) => ({
  ...(await orig<typeof import('../../hooks/useSessionBell')>()),
  useSessionBell: () => ({ bells: new Map(), bellFor: () => ({ mode: 'auto' }), setBell: vi.fn(), mutedSessions: new Set(), isMuted: () => false, toggleMute: vi.fn() }),
}));
vi.mock('../herald/HeraldLauncher', () => ({ HeraldLauncher: () => null }));
vi.mock('../../context/HeraldContext', () => ({ useHeraldUi: () => ({ off: false }) }));
vi.mock('../agents/AgentsNavButton', () => ({ AgentsNavButton: () => null }));
vi.mock('../review/ReviewSidebarPill', () => ({ ReviewSidebarPill: () => null }));
vi.mock('../stuck/StuckBadge', () => ({ StuckBadge: () => null }));
vi.mock('../babysit/BabysitBadge', () => ({ BabysitBadge: () => null }));
vi.mock('../ServerFreshness', () => ({ ServerFreshness: () => null }));
vi.mock('../NewSessionPanel', () => ({ NewSessionPanel: () => null }));
vi.mock('../TmuxModal', () => ({ TmuxModal: () => null }));
vi.mock('../ServerForm', () => ({ ServerForm: () => null }));

import { SessionSidebar } from '../SessionSidebar';
import { ServerCard } from '../MobileDashboard';

const main = { id: 'main', name: 'main', projectPath: '/g', status: 'idle', lastActivity: 3 } as SessionSummary;
const childA = {
  id: 'kid-a', name: 'kid-a', projectPath: '/g', status: 'working', lastActivity: 2,
  thread: { parentId: 'main', title: 'Task A', projectName: 'guyde' },
} as SessionSummary;
const childB = {
  id: 'kid-b', name: 'kid-b', projectPath: '/g', status: 'idle', lastActivity: 1, friendlyName: 'dir-name',
  thread: { parentId: 'main', title: 'Task B', pending: true },
} as SessionSummary;
const summary = { sessions: [main, childA, childB], totalSessions: 3, waitingCount: 0, workingCount: 1 } as unknown as ServerSummary;

describe('Codex-app child chats nest under their parent', () => {
  beforeEach(() => sendRequest.mockReset().mockResolvedValue({ success: true }));
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('desktop sidebar: children under the parent, titles shown, collapsible', () => {
    const onSelectSession = vi.fn();
    render(<SessionSidebar summaries={new Map([['srv', summary]])} activeSession={null} onSelectSession={onSelectSession} />);
    expect(document.querySelectorAll('.sidebar-session')).toHaveLength(1);
    const kids = document.querySelectorAll('.sidebar-thread-child');
    expect(kids).toHaveLength(2);
    expect(screen.getByText('Task A')).toBeTruthy();
    expect(screen.getByText('Task B')).toBeTruthy();
    expect(screen.getByText('Starting')).toBeTruthy();
    fireEvent.click(kids[0]);
    expect(onSelectSession).toHaveBeenCalledWith('srv', 'kid-a');
    fireEvent.click(screen.getByTitle('2 child chats'));
    expect(document.querySelectorAll('.sidebar-thread-child')).toHaveLength(0);
    expect(screen.getByText('+2')).toBeTruthy();
  });

  it('mobile list: children in an indented block with a toggle', () => {
    const noop = vi.fn();
    render(
      <ServerCard
        snap={snap as never}
        summary={summary}
        onSelectSession={noop}
        onToggleEnabled={noop}
        onDelete={noop}
        onEdit={noop}
        isEnabled
        onNewSession={noop}
        onNewProject={noop}
        onTmuxSessions={noop}
        newSessionOpen={false}
      />,
    );
    expect(document.querySelectorAll('.mobile-thread-child')).toHaveLength(2);
    expect(screen.getByText('Task B')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /2 child chats/ }));
    expect(document.querySelectorAll('.mobile-thread-child')).toHaveLength(0);
    expect(document.querySelectorAll('.mobile-session-item')).toHaveLength(1);
  });
});
