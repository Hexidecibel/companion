import { sessionToneKey, toneStore } from '../services/tts/tonePolicy';
import { bellFor, type BellMap, type SessionBellMode } from '../hooks/useSessionBell';
import { SessionBellIcon, bellMenuItems } from './SessionBellIcon';
import { ServerFreshness } from './ServerFreshness';
import { backgroundWorkLabel } from '../utils/backgroundWork';
import { eventBus } from '../utils/eventBus';
import { useState, useMemo, useEffect, useCallback, lazy, Suspense } from 'react';
import { ServerSummary, ActiveSession, SessionSummary, WorkGroup, WorkerSession } from '../types';
import { useConnections } from '../hooks/useConnections';
import { useServers } from '../hooks/useServers';
import { connectionManager } from '../services/ConnectionManager';
import { NewSessionPanel } from './NewSessionPanel';
import { TmuxModal } from './TmuxModal';

import { ReviewSidebarPill } from './review/ReviewSidebarPill';
import { StuckBadge } from './stuck/StuckBadge';
import { BabysitBadge } from './babysit/BabysitBadge';

const NewProjectModal = lazy(() => import('./NewProjectModal').then(m => ({ default: m.NewProjectModal })));
import { ServerForm } from './ServerForm';
import { ContextMenu, ContextMenuEntry } from './ContextMenu';
import { ConfirmDialog } from './ConfirmDialog';
import { RemoveSessionDialog } from './RemoveSessionDialog';
import { RenameSessionDialog } from './RenameSessionDialog';
import { getFontScale, saveFontScale } from '../services/storage';
import { Sparkline } from './Sparkline';
import { SkeletonSessionCard } from './Skeleton';
import { HeraldLauncher } from './herald/HeraldLauncher';
import { AgentsNavButton } from './agents/AgentsNavButton';
import { useConnectionHealth, ServerHealth } from '../hooks/useConnectionHealth';
import { ApiKeyBadge, ProfileBadge } from './ProfilePicker';
import { SessionRecap } from './SessionRecap';
import { nestChildSessions, sessionTitle } from '../utils/threadTree';
import { shownStatus } from '../services/connectionDisplay';

interface SessionSidebarProps {
  summaries: Map<string, ServerSummary>;
  activeSession: ActiveSession | null;
  onSelectSession: (serverId: string, sessionId: string) => void;
  onSessionCreated?: (serverId: string, sessionName: string) => void;
  onOpenInSplit?: (serverId: string, sessionId: string) => void;
  onCloseSplit?: () => void;
  secondarySession?: ActiveSession | null;
  onNotificationSettings?: () => void;
  onSettings?: () => void;
  onRemoteCapabilities?: (serverId: string) => void;
  onConcierge?: (serverId: string) => void;
  mutedSessions?: Set<string>;
  onToggleMute?: (serverId: string, sessionId: string) => void;
  /** Session bells (off / on / auto); when set with onSetBell the menu offers Bell: Auto / On / Off. */
  sessionBells?: BellMap;
  onSetBell?: (serverId: string, sessionId: string, mode: SessionBellMode) => void;
  workGroups?: Map<string, WorkGroup[]>;
  mobileOpen?: boolean;
  showJumpNumbers?: boolean;
  jumpNumberMap?: Map<string, number>;
  style?: React.CSSProperties;
  /** Open the all-sessions Agents page. */
  onOpenAgents?: () => void;
  agentsActive?: boolean;
}

export const STATUS_DOT_CLASS: Record<SessionSummary['status'], string> = {
  waiting: 'status-dot-blue status-dot-pulse status-dot-waiting',
  working: 'status-dot-blue status-dot-working',
  idle: 'status-dot-gray',
  error: 'status-dot-red',
};

type StatusFilter = 'all' | 'waiting' | 'working' | 'idle';

function formatRelativeTime(timestamp: number): string {
  const delta = Date.now() - timestamp;
  if (delta < 60_000) return 'now';
  const mins = Math.floor(delta / 60_000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

const STATUS_PRIORITY: Record<SessionSummary['status'], number> = {
  waiting: 0,
  working: 0,
  error: 1,
  idle: 2,
};

function sortSessions(sessions: SessionSummary[]): SessionSummary[] {
  return [...sessions].sort((a, b) => {
    // Active sessions (waiting/working) always above idle
    const pDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
    if (pDiff !== 0) return pDiff;
    // Within same priority, most recently active first
    return b.lastActivity - a.lastActivity;
  });
}

function filterSessions(sessions: SessionSummary[], filter: StatusFilter): SessionSummary[] {
  if (filter === 'all') return sessions;
  return sessions.filter((s) => s.status === filter);
}

function buildHealthTooltip(health: ServerHealth): string {
  const parts: string[] = [];
  parts.push(`Status: ${health.status}`);
  if (health.latencyMs !== null) {
    parts.push(`Latency: ${health.latencyMs}ms`);
  }
  if (health.reconnectCount > 0) {
    parts.push(`Reconnects: ${health.reconnectCount}`);
  }
  if (health.lastMessageAt) {
    const ago = Math.round((Date.now() - health.lastMessageAt) / 1000);
    if (ago < 60) {
      parts.push(`Last message: ${ago}s ago`);
    } else if (ago < 3600) {
      parts.push(`Last message: ${Math.floor(ago / 60)}m ago`);
    }
  }
  if (health.error) {
    parts.push(`Error: ${health.error}`);
  }
  return parts.join('\n');
}

const WORKER_STATUS_DOT: Record<string, string> = {
  spawning: 'status-dot-gray',
  working: 'status-dot-blue status-dot-working',
  waiting: 'status-dot-blue status-dot-pulse status-dot-waiting',
  completed: 'status-dot-green',
  error: 'status-dot-red',
};

interface ContextMenuState {
  type: 'server' | 'session' | 'worker';
  position: { x: number; y: number };
  serverId: string;
  sessionId?: string;
  tmuxSessionName?: string;
  workerId?: string;
  workerGroupId?: string;
}

export function SessionSidebar({
  summaries,
  activeSession,
  onSelectSession,
  onSessionCreated,
  onOpenInSplit,
  onCloseSplit,
  secondarySession,
  onNotificationSettings,
  onSettings,
  onRemoteCapabilities,
  onConcierge,
  mutedSessions,
  onToggleMute,
  sessionBells,
  onSetBell,
  workGroups,
  mobileOpen,
  showJumpNumbers,
  jumpNumberMap,
  style,
  onOpenAgents,
  agentsActive,
}: SessionSidebarProps) {
  const { snapshots } = useConnections();
  const { getServer, toggleEnabled, deleteServer } = useServers();
  const healthEntries = useConnectionHealth();
  const healthByServer = useMemo(() => {
    const map = new Map<string, ServerHealth>();
    for (const h of healthEntries) map.set(h.serverId, h);
    return map;
  }, [healthEntries]);
  const [newSessionServerId, setNewSessionServerId] = useState<string | null>(null);
  const [tmuxServerId, setTmuxServerId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [fontScale, setFontScale] = useState(getFontScale);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ serverId: string; sessionId: string } | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ serverId: string; sessionId: string; currentName: string } | null>(null);
  const [deleteServerId, setDeleteServerId] = useState<string | null>(null);
  // undefined = not open, null = adding new, string = editing existing
  const [editingServerId, setEditingServerId] = useState<string | undefined | null>(undefined);
  const [newProjectServerId, setNewProjectServerId] = useState<string | null>(null);

  // Track sessions that transitioned to "waiting" while not actively viewed
  const [unseenWaiting, setUnseenWaiting] = useState<Set<string>>(new Set());

  // Listen for 'open-add-server' custom event (from command palette)
  useEffect(() => {
    const handler = () => setEditingServerId(null);
    return eventBus.on('open-add-server', handler);
  }, []);

  // Listen for 'open-new-project' custom event (from command palette)
  useEffect(() => {
    const handler = () => {
      // Open for the first connected server
      const connected = snapshots.find(s => s.state.status === 'connected');
      if (connected) setNewProjectServerId(connected.serverId);
    };
    return eventBus.on('open-new-project', handler);
  }, [snapshots]);

  // Track sessions that go to "waiting" status while not active
  useEffect(() => {
    const waitingSessions = new Set<string>();
    for (const [serverId, summary] of summaries) {
      for (const session of summary.sessions) {
        if (session.status === 'waiting') {
          const key = `${serverId}:${session.id}`;
          waitingSessions.add(key);
        }
      }
    }
    setUnseenWaiting(prev => {
      const next = new Set(prev);
      // Add new waiting sessions (except active)
      const activeKey = activeSession ? `${activeSession.serverId}:${activeSession.sessionId}` : '';
      for (const key of waitingSessions) {
        if (key !== activeKey) next.add(key);
      }
      // Remove sessions no longer waiting
      for (const key of next) {
        if (!waitingSessions.has(key)) next.delete(key);
      }
      return next;
    });
  }, [summaries, activeSession]);

  // Clear attention badge when session becomes active
  useEffect(() => {
    if (!activeSession) return;
    const key = `${activeSession.serverId}:${activeSession.sessionId}`;
    setUnseenWaiting(prev => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, [activeSession]);

  // Listen for in-app notifications (when tab is focused but session is not active)
  useEffect(() => {
    const handler = (data: { title: string; body?: string; tag?: string }) => {
      const tag = data.tag;
      if (!tag) return;
      // Try to find matching session row and add alert animation
      const row = document.querySelector(`[data-session-tag="${tag}"]`);
      if (row) {
        row.classList.add('sidebar-session-alert');
        setTimeout(() => row.classList.remove('sidebar-session-alert'), 2000);
      }
    };
    return eventBus.on('companion-in-app-notification', handler);
  }, []);

  // Count total sessions across all servers for filter visibility
  const totalSessionCount = useMemo(() => {
    let count = 0;
    for (const snap of snapshots) {
      const summary = summaries.get(snap.serverId);
      if (summary) count += summary.sessions.length;
    }
    return count;
  }, [snapshots, summaries]);

  // Find the server name for the tmux modal
  const tmuxServerName = useMemo(() => {
    if (!tmuxServerId) return '';
    const snap = snapshots.find((s) => s.serverId === tmuxServerId);
    return snap?.serverName ?? '';
  }, [tmuxServerId, snapshots]);

  // Build a set of session IDs that are workers in any active work group
  const workerSessionIds = useMemo(() => {
    const ids = new Set<string>();
    if (!workGroups) return ids;
    for (const groups of workGroups.values()) {
      for (const group of groups) {
        if (group.status === 'completed' || group.status === 'cancelled') continue;
        for (const worker of group.workers) {
          if (worker.sessionId) ids.add(worker.sessionId);
        }
      }
    }
    return ids;
  }, [workGroups]);

  const toggleGroupCollapse = (groupId: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const handleServerContextMenu = useCallback((e: React.MouseEvent, serverId: string) => {
    e.preventDefault();
    setContextMenu({
      type: 'server',
      position: { x: e.clientX, y: e.clientY },
      serverId,
    });
  }, []);

  const handleSessionContextMenu = useCallback((e: React.MouseEvent, serverId: string, sessionId: string, tmuxSessionName?: string) => {
    e.preventDefault();
    setContextMenu({
      type: 'session',
      position: { x: e.clientX, y: e.clientY },
      serverId,
      sessionId,
      tmuxSessionName,
    });
  }, []);

  const handleWorkerContextMenu = useCallback((e: React.MouseEvent, serverId: string, worker: WorkerSession, group: WorkGroup) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      type: 'worker',
      position: { x: e.clientX, y: e.clientY },
      serverId,
      sessionId: worker.sessionId,
      tmuxSessionName: worker.tmuxSessionName,
      workerId: worker.id,
      workerGroupId: group.id,
    });
  }, []);

  const buildWorkerMenuItems = useCallback((serverId: string, sessionId: string, tmuxSessionName?: string): ContextMenuEntry[] => {
    const isMuted = mutedSessions?.has(sessionId) ?? false;
    const items: ContextMenuEntry[] = [];

    if (onSetBell) {
      items.push(...bellMenuItems(bellFor(sessionBells ?? new Map(), sessionId), (mode) => onSetBell(serverId, sessionId, mode)));
    } else if (onToggleMute) {
      items.push({
        label: isMuted ? 'Unmute' : 'Mute',
        onClick: () => onToggleMute(serverId, sessionId),
      });
    }

    if (tmuxSessionName) {
      if (items.length > 0) items.push(null);
      items.push({
        label: 'Kill Worker',
        danger: true,
        onClick: () => {
          const conn = connectionManager.getConnection(serverId);
          if (conn) {
            conn.sendRequest('kill_tmux_session', { sessionName: tmuxSessionName });
          }
        },
      });
    }

    return items;
  }, [mutedSessions, onToggleMute, sessionBells, onSetBell]);

  const buildServerMenuItems = useCallback((serverId: string): ContextMenuEntry[] => {
    const snap = snapshots.find((s) => s.serverId === serverId);
    const server = getServer(serverId);
    const isConnected = snap?.state.status === 'connected';
    const isDisabled = server?.enabled === false;
    const conn = connectionManager.getConnection(serverId);

    const items: ContextMenuEntry[] = [
      { label: 'Edit Server', onClick: () => setEditingServerId(serverId) },
      { label: 'New Session', onClick: () => setNewSessionServerId(serverId), disabled: !isConnected },
    ];

    if (onRemoteCapabilities) {
      items.push({
        label: 'Remote Capabilities',
        onClick: () => onRemoteCapabilities(serverId),
        disabled: !isConnected,
      });
    }

    if (onConcierge) {
      items.push({
        label: 'Open Concierge',
        onClick: () => onConcierge(serverId),
        disabled: !isConnected,
      });
    }

    items.push(null);

    if (!isConnected) {
      items.push({ label: 'Connect', onClick: () => { if (server) connectionManager.connectServer(server); }, disabled: isDisabled });
    } else {
      items.push({ label: 'Disconnect', onClick: () => connectionManager.disconnectServer(serverId) });
      items.push({ label: 'Reconnect', onClick: () => conn?.reconnect() });
    }

    items.push(null);
    items.push({
      label: isDisabled ? 'Enable' : 'Disable',
      onClick: () => toggleEnabled(serverId),
    });
    items.push({
      label: 'Delete',
      danger: true,
      onClick: () => setDeleteServerId(serverId),
    });

    return items;
  }, [snapshots, getServer, toggleEnabled, onRemoteCapabilities, onConcierge]);

  const buildSessionMenuItems = useCallback((serverId: string, sessionId: string, tmuxSessionName?: string): ContextMenuEntry[] => {
    const isMuted = mutedSessions?.has(sessionId) ?? false;
    const isSecondary = secondarySession?.serverId === serverId && secondarySession?.sessionId === sessionId;
    const isActive = activeSession?.serverId === serverId && activeSession?.sessionId === sessionId;

    const items: ContextMenuEntry[] = [];

    // Split view options (desktop only)
    if (onOpenInSplit && !isActive && !isSecondary) {
      items.push({
        label: 'Open in Split',
        onClick: () => onOpenInSplit(serverId, sessionId),
      });
    }
    if (onCloseSplit && isSecondary) {
      items.push({
        label: 'Close Split',
        onClick: () => onCloseSplit(),
      });
    }

    // Rename
    items.push({
      label: 'Rename',
      onClick: () => {
        const currentName = summaries.get(serverId)?.sessions.find(s => s.id === sessionId)?.friendlyName || '';
        setRenameTarget({ serverId, sessionId, currentName });
      },
    });

    if (onSetBell) {
      if (items.length > 0) items.push(null);
      items.push(...bellMenuItems(bellFor(sessionBells ?? new Map(), sessionId), (mode) => onSetBell(serverId, sessionId, mode)));
    } else if (onToggleMute) {
      if (items.length > 0) items.push(null);
      items.push({
        label: isMuted ? 'Unmute' : 'Mute',
        onClick: () => onToggleMute(serverId, sessionId),
      });
    }
    // Herald's inbox tones for this session, on this device only.
    const toneKey = sessionToneKey(serverId, sessionId);
    const tonesMuted = toneStore.isSessionMuted(toneKey);
    items.push({
      label: tonesMuted ? 'Unmute Herald tones' : 'Mute Herald tones',
      onClick: () => toneStore.setSessionMuted(toneKey, !tonesMuted),
    });

    if (tmuxSessionName) {
      if (items.length > 0) items.push(null);
      items.push({
        label: 'Kill Session',
        danger: true,
        onClick: () => {
          const conn = connectionManager.getConnection(serverId);
          if (conn) {
            conn.sendRequest('kill_tmux_session', { sessionName: tmuxSessionName });
          }
        },
      });
    }

    items.push({
      label: 'Remove Session',
      danger: true,
      onClick: () => setRemoveTarget({ serverId, sessionId }),
    });

    return items;
  }, [mutedSessions, onToggleMute, sessionBells, onSetBell, onOpenInSplit, onCloseSplit, secondarySession, activeSession, summaries]);

  return (
    <aside className={`sidebar${mobileOpen ? ' sidebar-open' : ''}`} style={style}>
      <div className="sidebar-header">
        <span className="sidebar-title">Companion</span>
        <div className="sidebar-header-actions">
          <HeraldLauncher variant="sidebar" />
          {onNotificationSettings && (
            <button
              className="sidebar-bell-btn"
              onClick={onNotificationSettings}
              title="Notification settings"
            >
              &#x1F514;
            </button>
          )}
          {onSettings && (
            <button
              className="sidebar-settings-btn"
              onClick={onSettings}
              title="Settings"
            >
              &#x2699;
            </button>
          )}
        </div>
      </div>

      {totalSessionCount > 1 && (
        <div className="sidebar-filter">
          {(['all', 'waiting', 'working', 'idle'] as StatusFilter[]).map((f) => (
            <button
              key={f}
              className={`sidebar-filter-btn ${statusFilter === f ? 'active' : ''}`}
              onClick={() => setStatusFilter(f)}
            >
              {f === 'all' ? 'All' : f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
      )}

      {onOpenAgents && (
        <div className="agents-nav-row">
          <AgentsNavButton onClick={onOpenAgents} active={agentsActive} />
        </div>
      )}

      <div className="sidebar-sessions">
        {snapshots.length === 0 && (
          <div className="sidebar-empty">
            <span>No servers configured</span>
            <button className="sidebar-add-btn" onClick={() => setEditingServerId(null)}>
              Add Server
            </button>
          </div>
        )}

        {snapshots.map((snap) => {
          const summary = summaries.get(snap.serverId);
          // Displayed status: a reconnect that finishes within QUIET_RECONNECT_MS never flashes.
          const status = shownStatus(snap.state);
          const isConnected = status === 'connected';
          const allSessions = summary
            ? filterSessions(sortSessions(summary.sessions), statusFilter)
            : [];

          // Get active work groups for this server
          const serverGroups = (workGroups?.get(snap.serverId) || [])
            .filter(g => g.status === 'active' || g.status === 'merging');

          // Separate foreman sessions (that have a work group) from regular sessions
          const foremanSessionIds = new Set(serverGroups.map(g => g.foremanSessionId));

          // Sessions that are NOT workers (foremen + regular sessions)
          // Codex-app child chats (thread.parentId) nest under their parent row.
          const threadTree = nestChildSessions(allSessions.filter(s => !workerSessionIds.has(s.id)));
          const topLevelSessions = threadTree.topLevel;

          const health = healthByServer.get(snap.serverId);
          const healthTooltip = health ? buildHealthTooltip(health) : snap.serverName;

          return (
            <div key={snap.serverId} className="sidebar-server-group">
              <div
                className="sidebar-server-name"
                onContextMenu={(e) => handleServerContextMenu(e, snap.serverId)}
              >
                <span
                  className={`status-dot ${isConnected ? 'status-dot-green' : status === 'error' ? 'status-dot-red' : status === 'reconnecting' || status === 'connecting' ? 'status-dot-blue status-dot-pulse' : 'status-dot-gray'}`}
                  title={healthTooltip}
                />
                <span>{snap.serverName}</span>
                {summary && !isConnected && <ServerFreshness serverId={snap.serverId} status={status} />}
                {summary && summary.sessions.length > 0 && (
                  <span className="sidebar-session-count">{summary.sessions.length}</span>
                )}
                {isConnected && (
                  <>
                    <button
                      className="sidebar-new-session-btn"
                      onClick={() =>
                        setNewSessionServerId(
                          newSessionServerId === snap.serverId ? null : snap.serverId,
                        )
                      }
                      title="New session"
                    >
                      +
                    </button>
                    <button
                      className="sidebar-tmux-btn"
                      onClick={() => setNewProjectServerId(snap.serverId)}
                      title="New project"
                    >
                      P
                    </button>
                    <button
                      className="sidebar-tmux-btn"
                      onClick={() =>
                        setTmuxServerId(
                          tmuxServerId === snap.serverId ? null : snap.serverId,
                        )
                      }
                      title="Tmux sessions"
                    >
                      T
                    </button>
                    {onRemoteCapabilities && (
                      <button
                        className="sidebar-tmux-btn"
                        onClick={() => onRemoteCapabilities(snap.serverId)}
                        title="Remote capabilities & audit log"
                      >
                        R
                      </button>
                    )}
                    {onConcierge && (
                      <button
                        className="sidebar-tmux-btn"
                        onClick={() => onConcierge(snap.serverId)}
                        title="Concierge — fans work out across your servers"
                      >
                        C
                      </button>
                    )}
                  </>
                )}
              </div>

              {newSessionServerId === snap.serverId && (
                <NewSessionPanel
                  serverId={snap.serverId}
                  serverName={snap.serverName}
                  onCreated={(sid, name) => {
                    setNewSessionServerId(null);
                    onSessionCreated?.(sid, name);
                  }}
                  onClose={() => setNewSessionServerId(null)}
                />
              )}

              {!isConnected && (status === 'connecting' || status === 'reconnecting') && !summary && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0' }}>
                  <SkeletonSessionCard />
                  <SkeletonSessionCard />
                  <SkeletonSessionCard />
                </div>
              )}

              {!isConnected && status !== 'connecting' && status !== 'reconnecting' && (
                <div
                  className="sidebar-server-offline sidebar-reconnect-btn"
                  onClick={() => {
                    const server = getServer(snap.serverId);
                    if (server) connectionManager.connectServer({ ...server, enabled: true });
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  Reconnect
                </div>
              )}

              {summary && summary.sessions.length === 0 && (
                <div className="sidebar-server-offline">No active sessions</div>
              )}

              {summary && summary.sessions.length > 0 && allSessions.length === 0 && (
                <div className="sidebar-server-offline">No {statusFilter} sessions</div>
              )}

              {summary && allSessions.length > 0 &&
                (() => {
                  // Group sessions by projectPath for multi-session projects
                  const projectGroups: { path: string; name: string; sessions: SessionSummary[] }[] = [];
                  const groupMap = new Map<string, SessionSummary[]>();
                  const groupOrder: string[] = [];
                  for (const session of topLevelSessions) {
                    const key = session.projectPath || session.name;
                    if (!groupMap.has(key)) {
                      groupMap.set(key, []);
                      groupOrder.push(key);
                    }
                    groupMap.get(key)!.push(session);
                  }
                  for (const key of groupOrder) {
                    const sessions = groupMap.get(key)!;
                    projectGroups.push({
                      path: key,
                      name: key.split('/').pop() || key,
                      sessions,
                    });
                  }

                  // Cached sessions stay clickable while reconnecting / offline
                  // (the conversation opens from the offline cache).
                  return (<div>{projectGroups.map((group) => {
                    const showGroupHeader = group.sessions.length > 1;
                    const isGroupCollapsedProject = collapsedGroups.has(`project:${group.path}`);

                    return (
                      <div key={group.path}>
                        {showGroupHeader && (
                          <div
                            className="sidebar-project-header"
                            onClick={() => toggleGroupCollapse(`project:${group.path}`)}
                          >
                            <span className="sidebar-group-toggle-inline">
                              {isGroupCollapsedProject ? '\u25B6' : '\u25BC'}
                            </span>
                            <span className="sidebar-project-name">{group.name}</span>
                            <span className="sidebar-session-count">{group.sessions.length}</span>
                          </div>
                        )}
                        {(!showGroupHeader || !isGroupCollapsedProject) &&
                          group.sessions.map((session) => {
                  const isActive =
                    activeSession?.serverId === snap.serverId &&
                    activeSession?.sessionId === session.id;
                  const isSecondary =
                    secondarySession?.serverId === snap.serverId &&
                    secondarySession?.sessionId === session.id;

                  let sessionClass = 'sidebar-session';
                  if (isActive) sessionClass += ' active';
                  else if (isSecondary) sessionClass += ' active-secondary';
                  if (session.status === 'waiting') sessionClass += ' sidebar-session-waiting';

                  // Check if this session is a foreman with a work group
                  const foremanGroup = foremanSessionIds.has(session.id)
                    ? serverGroups.find(g => g.foremanSessionId === session.id)
                    : undefined;

                  const isGroupCollapsed = foremanGroup ? collapsedGroups.has(foremanGroup.id) : false;
                  const threadChildren = threadTree.childrenOf.get(session.id);
                  const threadKey = `threads:${snap.serverId}:${session.id}`;
                  const threadsCollapsed = collapsedGroups.has(threadKey);

                  return (
                    <div key={session.id}>
                      <div
                        className={sessionClass}
                        onClick={() => onSelectSession(snap.serverId, session.id)}
                        onContextMenu={(e) => handleSessionContextMenu(e, snap.serverId, session.id, session.tmuxSessionName)}
                      >
                        {foremanGroup && (
                          <button
                            className="sidebar-group-toggle"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleGroupCollapse(foremanGroup.id);
                            }}
                          >
                            {isGroupCollapsed ? '\u25B6' : '\u25BC'}
                          </button>
                        )}
                        {!foremanGroup && threadChildren && (
                          <button
                            className="sidebar-group-toggle"
                            title={`${threadChildren.length} child chat${threadChildren.length === 1 ? '' : 's'}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleGroupCollapse(threadKey);
                            }}
                          >
                            {threadsCollapsed ? '\u25B6' : '\u25BC'}
                          </button>
                        )}
                        {showJumpNumbers && jumpNumberMap?.has(session.id) && (
                          <span className="jump-badge">{jumpNumberMap.get(session.id)}</span>
                        )}
                        <span className={`status-dot ${isConnected ? STATUS_DOT_CLASS[session.status] : 'status-dot-gray'}`} />
                        {unseenWaiting.has(`${snap.serverId}:${session.id}`) && (
                          <span className="sidebar-attention-badge" />
                        )}
                        <div className="sidebar-session-info">
                          <span className="sidebar-session-name">
                            {sessionTitle(session)}
                            {threadChildren && threadsCollapsed && (
                              <span className="sidebar-thread-count"> +{threadChildren.length}</span>
                            )}
                            {foremanGroup && (
                              <span className="sidebar-foreman-label"> (foreman)</span>
                            )}
                            {session.agent === 'codex' && (
                              <span className="session-agent-label" title="OpenAI Codex CLI session"> Codex</span>
                            )}
                            {session.profileId && <ProfileBadge label={session.profileLabel || session.profileId} />}
                            {sessionBells ? (
                              <SessionBellIcon bell={bellFor(sessionBells, session.id)} />
                            ) : mutedSessions?.has(session.id) && (
                              <span className="sidebar-muted-icon" title="Notifications muted">&#x1F515;</span>
                            )}
                          </span>
                          {foremanGroup && (
                            <div className="sidebar-group-progress">
                              <div className="sidebar-group-progress-bar">
                                <div
                                  className="sidebar-group-progress-fill"
                                  style={{
                                    width: `${foremanGroup.workers.length > 0
                                      ? (foremanGroup.workers.filter(w => w.status === 'completed').length / foremanGroup.workers.length) * 100
                                      : 0}%`,
                                  }}
                                />
                              </div>
                              <span className="sidebar-group-progress-text">
                                {foremanGroup.workers.filter(w => w.status === 'completed').length}/{foremanGroup.workers.length}
                              </span>
                            </div>
                          )}
                          {!foremanGroup && (backgroundWorkLabel(session.backgroundWork) || session.currentActivity) && (
                            <span className={`sidebar-session-activity${session.backgroundWork ? ' background-work' : ''}`}>
                              {backgroundWorkLabel(session.backgroundWork) || session.currentActivity}
                            </span>
                          )}
                        </div>
                        {!foremanGroup && <SessionRecap recap={session.latestRecap} />}
                        {/* Outside the name so a long name cannot cut it off; it takes the sparkline's room. */}
                        <ApiKeyBadge auth={session.auth} />
                        <StuckBadge serverId={snap.serverId} sessionId={session.id} />
                        <BabysitBadge serverId={snap.serverId} sessionId={session.id} />
                        <ReviewSidebarPill serverId={snap.serverId} sessionId={session.id} />
                        {!session.auth?.overridesLogin && session.recentTimestamps && session.recentTimestamps.length > 0 && (
                          <Sparkline timestamps={session.recentTimestamps} />
                        )}
                        <span className="sidebar-session-time">
                          {formatRelativeTime(session.lastActivity)}
                        </span>
                      </div>

                      {/* Worker sessions nested under foreman */}
                      {foremanGroup && !isGroupCollapsed && (
                        <div className="sidebar-worker-list">
                          {foremanGroup.workers.map((worker, idx) => {
                            const isWorkerActive =
                              activeSession?.serverId === snap.serverId &&
                              activeSession?.sessionId === worker.sessionId;
                            const isLast = idx === foremanGroup.workers.length - 1;

                            return (
                              <div
                                key={worker.id}
                                className={`sidebar-worker ${isWorkerActive ? 'active' : ''}`}
                                onClick={() => onSelectSession(snap.serverId, worker.sessionId)}
                                onContextMenu={(e) => handleWorkerContextMenu(e, snap.serverId, worker, foremanGroup)}
                              >
                                <span className="sidebar-worker-connector">
                                  {isLast ? '\u2514' : '\u251C'}
                                </span>
                                <span className={`status-dot ${WORKER_STATUS_DOT[worker.status] || 'status-dot-gray'}`} />
                                <div className="sidebar-session-info">
                                  <span className="sidebar-session-name">
                                    {worker.taskSlug}
                                  </span>
                                  {worker.lastActivity && worker.status === 'working' && (
                                    <span className="sidebar-session-activity">
                                      {worker.lastActivity}
                                    </span>
                                  )}
                                  {worker.status === 'waiting' && (
                                    <span className="sidebar-session-activity sidebar-worker-waiting">
                                      Waiting for input
                                    </span>
                                  )}
                                  {worker.status === 'completed' && (
                                    <span className="sidebar-session-activity sidebar-worker-done">
                                      Done
                                    </span>
                                  )}
                                  {worker.status === 'error' && (
                                    <span className="sidebar-session-activity sidebar-worker-error">
                                      Error
                                    </span>
                                  )}
                                </div>
                                <span className="sidebar-session-time">
                                  {formatRelativeTime(worker.startedAt)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Codex-app child chats nested under the chat that created them */}
                      {threadChildren && !threadsCollapsed && (
                        <div className="sidebar-worker-list sidebar-thread-list">
                          {threadChildren.map(({ session: child, depth }, idx) => {
                            const isChildActive =
                              activeSession?.serverId === snap.serverId &&
                              activeSession?.sessionId === child.id;
                            const isLast = idx === threadChildren.length - 1;
                            return (
                              <div
                                key={child.id}
                                className={`sidebar-worker sidebar-thread-child ${isChildActive ? 'active' : ''}${child.status === 'waiting' ? ' sidebar-session-waiting' : ''}`}
                                style={depth > 1 ? { paddingLeft: 8 + (depth - 1) * 14 } : undefined}
                                onClick={() => onSelectSession(snap.serverId, child.id)}
                                onContextMenu={(e) => handleSessionContextMenu(e, snap.serverId, child.id, child.tmuxSessionName)}
                              >
                                <span className="sidebar-worker-connector">
                                  {isLast ? '\u2514' : '\u251C'}
                                </span>
                                <span className={`status-dot ${isConnected ? STATUS_DOT_CLASS[child.status] : 'status-dot-gray'}`} />
                                {unseenWaiting.has(`${snap.serverId}:${child.id}`) && (
                                  <span className="sidebar-attention-badge" />
                                )}
                                <div className="sidebar-session-info">
                                  <span className="sidebar-session-name">{sessionTitle(child)}</span>
                                  {child.thread?.pending ? (
                                    <span className="sidebar-session-activity sidebar-thread-pending">Starting</span>
                                  ) : (backgroundWorkLabel(child.backgroundWork) || child.currentActivity) ? (
                                    <span className="sidebar-session-activity">
                                      {backgroundWorkLabel(child.backgroundWork) || child.currentActivity}
                                    </span>
                                  ) : null}
                                </div>
                                <StuckBadge serverId={snap.serverId} sessionId={child.id} />
                                <span className="sidebar-session-time">
                                  {formatRelativeTime(child.lastActivity)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                      </div>
                    );
                  })}</div>);
                })()}
            </div>
          );
        })}

      </div>

      {snapshots.length > 0 && (
        <button
          className="sidebar-add-server-btn"
          onClick={() => setEditingServerId(null)}
        >
          + Add Server
        </button>
      )}

      {tmuxServerId && (
        <TmuxModal
          serverId={tmuxServerId}
          serverName={tmuxServerName}
          onClose={() => setTmuxServerId(null)}
        />
      )}

      {newProjectServerId && (
        <Suspense fallback={null}>
          <NewProjectModal
            serverId={newProjectServerId}
            onClose={() => setNewProjectServerId(null)}
            onComplete={(projectPath, sessionName) => {
              const sid = newProjectServerId;
              setNewProjectServerId(null);
              if (sessionName) {
                onSelectSession(sid, sessionName);
              } else {
                const summary = summaries.get(sid);
                const newSession = summary?.sessions.find(s => s.projectPath === projectPath);
                if (newSession) {
                  onSelectSession(sid, newSession.id);
                }
              }
            }}
          />
        </Suspense>
      )}

      {contextMenu && (
        <ContextMenu
          items={
            contextMenu.type === 'server'
              ? buildServerMenuItems(contextMenu.serverId)
              : contextMenu.type === 'worker'
              ? buildWorkerMenuItems(contextMenu.serverId, contextMenu.sessionId!, contextMenu.tmuxSessionName)
              : buildSessionMenuItems(contextMenu.serverId, contextMenu.sessionId!, contextMenu.tmuxSessionName)
          }
          position={contextMenu.position}
          onClose={() => setContextMenu(null)}
        />
      )}

      {renameTarget && (
        <RenameSessionDialog
          serverId={renameTarget.serverId}
          sessionId={renameTarget.sessionId}
          currentName={renameTarget.currentName}
          onClose={() => setRenameTarget(null)}
        />
      )}
      {removeTarget && (
        <RemoveSessionDialog
          serverId={removeTarget.serverId}
          sessionId={removeTarget.sessionId}
          onClose={() => setRemoveTarget(null)}
        />
      )}

      {deleteServerId && (
        <ConfirmDialog
          title={`Delete server "${getServer(deleteServerId)?.name || getServer(deleteServerId)?.host}"?`}
          confirmLabel="Delete"
          danger
          onConfirm={() => deleteServer(deleteServerId)}
          onClose={() => setDeleteServerId(null)}
        />
      )}

      {editingServerId !== undefined && (
        <ServerForm
          serverId={editingServerId ?? undefined}
          onClose={() => setEditingServerId(undefined)}
        />
      )}

      <div className="sidebar-footer">
        <span className="sidebar-footer-label">Text</span>
        <div className="sidebar-font-btns">
          {([
            { label: 'S', value: 0.85 },
            { label: 'M', value: 1.0 },
            { label: 'L', value: 1.15 },
            { label: 'XL', value: 1.3 },
          ] as const).map((p) => (
            <button
              key={p.label}
              className={`sidebar-font-btn ${fontScale === p.value ? 'active' : ''}`}
              onClick={() => {
                saveFontScale(p.value);
                setFontScale(p.value);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
