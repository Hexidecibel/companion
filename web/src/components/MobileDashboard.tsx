import { eventBus } from '../utils/eventBus';
import { ServerFreshness } from './ServerFreshness';
import { backgroundWorkLabel } from '../utils/backgroundWork';
import { SessionRecap } from './SessionRecap';
import { useState, useMemo, useRef, useCallback, useEffect, useLayoutEffect, lazy, Suspense } from 'react';
import { ServerSummary, SessionSummary, ActiveSession } from '../types';
import { useConnections } from '../hooks/useConnections';
import { useServers } from '../hooks/useServers';
import { useSessionBell, type SessionBell, type SessionBellMode } from '../hooks/useSessionBell';
import { SessionBellIcon, bellMenuItems } from './SessionBellIcon';
import { ServerForm } from './ServerForm';
import { NewSessionPanel } from './NewSessionPanel';
import { TmuxModal } from './TmuxModal';

const NewProjectModal = lazy(() => import('./NewProjectModal').then(m => ({ default: m.NewProjectModal })));
import { ContextMenu, ContextMenuEntry } from './ContextMenu';
import { RemoveSessionDialog } from './RemoveSessionDialog';
import { RenameSessionDialog } from './RenameSessionDialog';
import { ConnectionSnapshot } from '../services/ConnectionManager';
import { Sparkline } from './Sparkline';
import { connectionManager } from '../services/ConnectionManager';
import { HeraldLauncher } from './herald/HeraldLauncher';
import { AgentsNavButton } from './agents/AgentsNavButton';
import { SkeletonSessionCard } from './Skeleton';
import { StuckBadge } from './stuck/StuckBadge';
import { BabysitBadge } from './babysit/BabysitBadge';
import { ApiKeyBadge, ProfileBadge } from './ProfilePicker';
import { MissionControl } from './mission/MissionControl';
import { nestChildSessions, sessionTitle } from '../utils/threadTree';
import { shownStatus } from '../services/connectionDisplay';

export type MobileViewMode = 'list' | 'overview';
export const MOBILE_VIEW_KEY = 'companion_mobile_view';

export function loadMobileViewMode(): MobileViewMode {
  try {
    return localStorage.getItem(MOBILE_VIEW_KEY) === 'overview' ? 'overview' : 'list';
  } catch {
    return 'list';
  }
}

function saveMobileViewMode(mode: MobileViewMode): void {
  try {
    localStorage.setItem(MOBILE_VIEW_KEY, mode);
  } catch {
    // blocked storage: the choice holds for this run
  }
}

const STATUS_DOT_CLASS: Record<SessionSummary['status'], string> = {
  waiting: 'status-dot-blue status-dot-pulse status-dot-waiting',
  working: 'status-dot-blue status-dot-working',
  idle: 'status-dot-gray',
  error: 'status-dot-red',
};

const STATUS_PRIORITY: Record<SessionSummary['status'], number> = {
  waiting: 0,
  working: 1,
  error: 2,
  idle: 3,
};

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

function sortSessions(sessions: SessionSummary[]): SessionSummary[] {
  return [...sessions].sort((a, b) => {
    const pDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
    if (pDiff !== 0) return pDiff;
    return b.lastActivity - a.lastActivity;
  });
}

interface MobileDashboardProps {
  summaries: Map<string, ServerSummary>;
  activeSession: ActiveSession | null;
  onSelectSession: (serverId: string, sessionId: string) => void;
  onSessionCreated?: (serverId: string, sessionName: string) => void;
  onSettings?: () => void;
  onRemoteCapabilities?: (serverId: string) => void;
  onConcierge?: (serverId: string) => void;
  onOpenInSplit?: (serverId: string, sessionId: string) => void;
  onCloseSplit?: () => void;
  secondarySession?: ActiveSession | null;
  /** Open the all-sessions Agents page. */
  onOpenAgents?: () => void;
  /** A session (or the Agents page) covers the dashboard: stay mounted, keep the scroll spot. */
  hidden?: boolean;
  /** Overview tile tap: open the session (pending = a prompt waits there). */
  onOpenFromOverview?: (serverId: string, sessionId: string, pending: boolean) => void;
}

export function MobileDashboard({
  summaries,
  onSelectSession,
  onSessionCreated,
  onSettings,
  onRemoteCapabilities,
  onConcierge,
  onOpenInSplit,
  onCloseSplit,
  secondarySession,
  onOpenAgents,
  hidden,
  onOpenFromOverview,
}: MobileDashboardProps) {
  const { snapshots } = useConnections();
  const { servers, toggleEnabled, deleteServer } = useServers();
  const [addingServer, setAddingServer] = useState(false);
  const [editingServerId, setEditingServerId] = useState<string | undefined>();
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [newSessionServerId, setNewSessionServerId] = useState<string | null>(null);
  const [newProjectServerId, setNewProjectServerId] = useState<string | null>(null);
  const [tmuxServerId, setTmuxServerId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<MobileViewMode>(loadMobileViewMode);
  const pickViewMode = useCallback((mode: MobileViewMode) => {
    setViewMode(mode);
    saveMobileViewMode(mode);
  }, []);

  // Scroll spot survives a session being opened over the (hidden) dashboard.
  const contentRef = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    if (hidden) return;
    if (savedScroll.current > 0 && el.scrollTop !== savedScroll.current) el.scrollTop = savedScroll.current;
  }, [hidden]);
  const handleContentScroll = useCallback(() => {
    if (!hiddenRef.current && contentRef.current) savedScroll.current = contentRef.current.scrollTop;
  }, []);

  const serverNames = useMemo(() => new Map(snapshots.map((s) => [s.serverId, s.serverName])), [snapshots]);
  const openFromOverview = useCallback((serverId: string, sessionId: string, pending: boolean) => {
    if (onOpenFromOverview) onOpenFromOverview(serverId, sessionId, pending);
    else onSelectSession(serverId, sessionId);
  }, [onOpenFromOverview, onSelectSession]);

  // Signal to Dashboard that a modal overlay is open (for back gesture coordination)
  // (Not while hidden: a session view on top owns the flag then.)
  useEffect(() => {
    if (hidden) return;
    const isOverlay = !!newSessionServerId || !!newProjectServerId || !!tmuxServerId || addingServer || !!editingServerId;
    document.body.dataset.overlay = isOverlay ? 'true' : '';
    return () => { document.body.dataset.overlay = ''; };
  }, [hidden, newSessionServerId, newProjectServerId, tmuxServerId, addingServer, editingServerId]);

  // Listen for close-overlay event from Dashboard's back gesture handler
  useEffect(() => {
    if (hidden) return;
    const handler = () => {
      // Close innermost modal first
      if (newSessionServerId) setNewSessionServerId(null);
      else if (newProjectServerId) setNewProjectServerId(null);
      else if (tmuxServerId) setTmuxServerId(null);
      else if (editingServerId) setEditingServerId(undefined);
      else if (addingServer) setAddingServer(false);
    };
    return eventBus.on('close-overlay', handler);
  }, [hidden, newSessionServerId, newProjectServerId, tmuxServerId, editingServerId, addingServer]);

  // Check if any session across all servers needs attention
  const hasWaiting = useMemo(() => {
    for (const summary of summaries.values()) {
      if (summary.waitingCount > 0) return true;
    }
    return false;
  }, [summaries]);

  const tmuxServerName = useMemo(() => {
    if (!tmuxServerId) return '';
    const snap = snapshots.find((s) => s.serverId === tmuxServerId);
    return snap?.serverName ?? '';
  }, [tmuxServerId, snapshots]);

  return (
    <div className="mobile-dashboard" style={hidden ? { display: 'none' } : undefined} aria-hidden={hidden || undefined}>
      <header className="mobile-dashboard-header">
        <h1 className="mobile-dashboard-title">Companion</h1>
        <div className="mobile-dashboard-header-actions">
          {snapshots.length > 0 && (
            <div className="mobile-view-toggle" role="group" aria-label="Dashboard view">
              <button
                type="button"
                className={`mobile-view-toggle__btn${viewMode === 'list' ? ' active' : ''}`}
                aria-pressed={viewMode === 'list'}
                onClick={() => pickViewMode('list')}
              >
                List
              </button>
              <button
                type="button"
                className={`mobile-view-toggle__btn${viewMode === 'overview' ? ' active' : ''}`}
                aria-pressed={viewMode === 'overview'}
                onClick={() => pickViewMode('overview')}
              >
                Overview
              </button>
            </div>
          )}
          <HeraldLauncher variant="mobile" />
          {hasWaiting && (
            <span className="mobile-attention-dot" title="Sessions need attention" />
          )}
          {onSettings && (
            <button
              className="mobile-settings-btn"
              onClick={onSettings}
              title="Settings"
            >
              &#x2699;
            </button>
          )}
        </div>
      </header>

      <div className="mobile-dashboard-content" ref={contentRef} onScroll={handleContentScroll}>
        {viewMode === 'overview' && snapshots.length > 0 && (
          <MissionControl summaries={summaries} serverNames={serverNames} onOpenSession={openFromOverview} />
        )}
        {viewMode === 'list' && onOpenAgents && snapshots.length > 0 && (
          <div className="agents-nav-row agents-nav-row--mobile">
            <AgentsNavButton onClick={onOpenAgents} />
          </div>
        )}
        {snapshots.length === 0 && !addingServer && (
          <div className="mobile-empty-state">
            <div className="mobile-empty-icon">&#x1F4E1;</div>
            <h2 className="mobile-empty-title">No Servers</h2>
            <p className="mobile-empty-subtitle">Add a server to get started</p>
            <button
              className="mobile-add-server-btn"
              onClick={() => setAddingServer(true)}
            >
              + Add Server
            </button>
          </div>
        )}

        {(viewMode === 'list' || snapshots.length === 0) && snapshots.map((snap) => {
          const server = servers.find(s => s.id === snap.serverId);
          const isEnabled = server?.enabled !== false;
          return (
            <div key={snap.serverId}>
              <ServerCard
                snap={snap}
                summary={summaries.get(snap.serverId)}
                onSelectSession={onSelectSession}
                onToggleEnabled={() => toggleEnabled(snap.serverId)}
                onDelete={() => {
                  if (confirmDelete === snap.serverId) {
                    deleteServer(snap.serverId);
                    setConfirmDelete(null);
                  } else {
                    setConfirmDelete(snap.serverId);
                  }
                }}
                onEdit={() => setEditingServerId(snap.serverId)}
                isEnabled={isEnabled}
                onNewSession={() =>
                  setNewSessionServerId(
                    newSessionServerId === snap.serverId ? null : snap.serverId,
                  )
                }
                onNewProject={() => setNewProjectServerId(snap.serverId)}
                onTmuxSessions={() =>
                  setTmuxServerId(
                    tmuxServerId === snap.serverId ? null : snap.serverId,
                  )
                }
                onRemoteCapabilities={onRemoteCapabilities ? () => onRemoteCapabilities(snap.serverId) : undefined}
                onConcierge={onConcierge ? () => onConcierge(snap.serverId) : undefined}
                onOpenInSplit={onOpenInSplit}
                onCloseSplit={onCloseSplit}
                secondarySessionId={secondarySession?.serverId === snap.serverId ? secondarySession.sessionId : null}
                newSessionOpen={newSessionServerId === snap.serverId}
              />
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
              {confirmDelete === snap.serverId && (
                <div className="mobile-confirm-delete">
                  Tap delete again to confirm, or{' '}
                  <button className="mobile-confirm-cancel" onClick={() => setConfirmDelete(null)}>
                    cancel
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {viewMode === 'list' && snapshots.length > 0 && !addingServer && (
          <button
            className="mobile-add-server-inline"
            onClick={() => setAddingServer(true)}
          >
            + Add Server
          </button>
        )}

        {addingServer && (
          <div className="mobile-server-form-wrap">
            <ServerForm onClose={() => setAddingServer(false)} />
          </div>
        )}

        {editingServerId && (
          <div className="mobile-server-form-wrap">
            <ServerForm
              serverId={editingServerId}
              onClose={() => setEditingServerId(undefined)}
            />
          </div>
        )}
      </div>

      {newProjectServerId && (
        <Suspense fallback={null}>
          <NewProjectModal
            serverId={newProjectServerId}
            onClose={() => setNewProjectServerId(null)}
            onComplete={(projectPath, sessionName) => {
              const serverId = newProjectServerId;
              setNewProjectServerId(null);
              if (sessionName) {
                onSelectSession(serverId, sessionName);
              } else {
                const summary = summaries.get(serverId);
                const newSession = summary?.sessions.find(s => s.projectPath === projectPath);
                if (newSession) {
                  onSelectSession(serverId, newSession.id);
                }
              }
            }}
          />
        </Suspense>
      )}

      {tmuxServerId && (
        <TmuxModal
          serverId={tmuxServerId}
          serverName={tmuxServerName}
          onClose={() => setTmuxServerId(null)}
        />
      )}
    </div>
  );
}

// --- Server Card Sub-component ---

// --- Mobile Session Item with long-press to kill ---

interface MobileSessionItemProps {
  session: SessionSummary;
  serverId: string;
  onSelect: () => void;
  onOpenInSplit?: (serverId: string, sessionId: string) => void;
  onCloseSplit?: () => void;
  isSecondary?: boolean;
  bell?: SessionBell;
  onSetBell?: (sessionId: string, mode: SessionBellMode) => void;
}

function MobileSessionItem({ session, serverId, onSelect, onOpenInSplit, onCloseSplit, isSecondary, bell, onSetBell }: MobileSessionItemProps) {
  const [killing, setKilling] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didLongPress = useRef(false);

  const openMenu = useCallback((x: number, y: number) => {
    setContextMenu({ x, y });
    if (navigator.vibrate) navigator.vibrate(50);
  }, []);

  const startLongPress = useCallback((e: React.TouchEvent | React.MouseEvent) => {
    didLongPress.current = false;
    const pos = 'touches' in e
      ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
      : { x: e.clientX, y: e.clientY };
    longPressTimer.current = setTimeout(() => {
      didLongPress.current = true;
      openMenu(pos.x, pos.y);
    }, 500);
  }, [openMenu]);

  const cancelLongPress = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const handleClick = useCallback(() => {
    if (didLongPress.current) {
      didLongPress.current = false;
      return;
    }
    if (contextMenu) return;
    onSelect();
  }, [contextMenu, onSelect]);

  const handleKill = useCallback(async () => {
    if (!session.tmuxSessionName) return;
    setKilling(true);
    const conn = connectionManager.getConnection(serverId);
    if (conn) {
      await conn.sendRequest('kill_tmux_session', { sessionName: session.tmuxSessionName });
    }
    setKilling(false);
  }, [serverId, session.tmuxSessionName]);

  const menuItems = useMemo((): ContextMenuEntry[] => {
    const items: ContextMenuEntry[] = [];
    if (isSecondary && onCloseSplit) {
      items.push({ label: 'Close Split', onClick: onCloseSplit });
    } else if (onOpenInSplit) {
      items.push({ label: 'Open in Split', onClick: () => onOpenInSplit(serverId, session.id) });
    }
    items.push({
      label: 'Rename',
      onClick: () => setRenaming(true),
    });
    if (onSetBell) {
      items.push(...bellMenuItems(bell ?? { mode: 'auto' }, (mode) => onSetBell(session.id, mode)));
    }
    if (session.tmuxSessionName) {
      items.push(null);
      items.push({ label: killing ? 'Killing...' : 'Kill Session', onClick: handleKill, danger: true, disabled: killing });
    }
    items.push({
      label: 'Remove Session',
      danger: true,
      onClick: () => setConfirmRemove(true),
    });
    return items;
  }, [isSecondary, onCloseSplit, onOpenInSplit, onSetBell, bell, session, serverId, killing, handleKill]);

  return (
    <div
      className={`mobile-session-item ${session.status === 'waiting' ? 'mobile-session-waiting' : ''}`}
      onClick={handleClick}
      onTouchStart={startLongPress}
      onTouchEnd={cancelLongPress}
      onTouchMove={cancelLongPress}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY);
      }}
    >
      {session.status === 'working' ? (
        <span className="mobile-session-spinner" />
      ) : (
        <span className={`status-dot ${STATUS_DOT_CLASS[session.status]}`} />
      )}
      <div className="mobile-session-info">
        <div className="mobile-session-name">
          {sessionTitle(session)}
          {session.agent === 'codex' && <span className="session-agent-label"> Codex</span>}
          {session.profileId && <ProfileBadge label={session.profileLabel || session.profileId} />}
          {bell && <SessionBellIcon bell={bell} />}
        </div>
        {session.thread?.pending ? (
          <div className="mobile-session-activity mobile-thread-pending">Starting</div>
        ) : (backgroundWorkLabel(session.backgroundWork) || session.currentActivity) && (
          <div className={`mobile-session-activity${session.backgroundWork ? ' background-work' : ''}`}>
            {backgroundWorkLabel(session.backgroundWork) || session.currentActivity}
          </div>
        )}
        <SessionRecap recap={session.latestRecap} />
        {session.subagentTotal && session.subagentTotal > 0 && (
          <div className="mobile-session-subagents">
            <span className={`mobile-subagent-dot ${session.subagentRunning ? 'running' : 'done'}`} />
            {session.subagentRunning
              ? `${session.subagentRunning} agent${session.subagentRunning !== 1 ? 's' : ''}`
              : `${session.subagentTotal} done`}
          </div>
        )}
      </div>
      {/* Outside the name so a long name cannot cut it off; it takes the sparkline's room. */}
      <ApiKeyBadge auth={session.auth} />
      <StuckBadge serverId={serverId} sessionId={session.id} />
      <BabysitBadge serverId={serverId} sessionId={session.id} />
      {!session.auth?.overridesLogin && session.recentTimestamps && session.recentTimestamps.length > 0 && (
        <Sparkline timestamps={session.recentTimestamps} />
      )}
      <span className="mobile-session-time">
        {formatRelativeTime(session.lastActivity)}
      </span>
      {contextMenu && menuItems.length > 0 && (
        <ContextMenu
          items={menuItems}
          position={contextMenu}
          onClose={() => setContextMenu(null)}
        />
      )}
      {confirmRemove && (
        <RemoveSessionDialog serverId={serverId} sessionId={session.id} onClose={() => setConfirmRemove(false)} />
      )}
      {renaming && (
        <RenameSessionDialog
          serverId={serverId}
          sessionId={session.id}
          currentName={session.friendlyName || ''}
          onClose={() => setRenaming(false)}
        />
      )}
    </div>
  );
}

interface ServerCardProps {
  snap: ConnectionSnapshot;
  summary: ServerSummary | undefined;
  onSelectSession: (serverId: string, sessionId: string) => void;
  onToggleEnabled: () => void;
  onDelete: () => void;
  onEdit: () => void;
  isEnabled: boolean;
  onNewSession: () => void;
  onNewProject: () => void;
  onTmuxSessions: () => void;
  onRemoteCapabilities?: () => void;
  onConcierge?: () => void;
  onOpenInSplit?: (serverId: string, sessionId: string) => void;
  onCloseSplit?: () => void;
  secondarySessionId?: string | null;
  newSessionOpen: boolean;
}

export { ServerCard };
export type { ServerCardProps };

function ServerCard({ snap, summary, onSelectSession, onToggleEnabled, onDelete, onEdit, isEnabled, onNewSession, onNewProject, onTmuxSessions, onRemoteCapabilities, onConcierge, onOpenInSplit, onCloseSplit, secondarySessionId, newSessionOpen }: ServerCardProps) {
  // Displayed status: a reconnect that finishes within QUIET_RECONNECT_MS never flashes.
  const status = shownStatus(snap.state);
  const isConnected = status === 'connected';
  const isConnecting = status === 'connecting' || status === 'reconnecting';
  const sessions = summary ? sortSessions(summary.sessions) : [];
  const waitingCount = summary?.waitingCount ?? 0;
  const { bellFor: bellOf, setBell } = useSessionBell(snap.serverId);
  const [collapsedThreads, setCollapsedThreads] = useState<Set<string>>(new Set());
  const toggleThreads = (id: string) =>
    setCollapsedThreads((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const dotClass = isConnected
    ? 'status-dot-green'
    : isConnecting
      ? 'status-dot-blue status-dot-pulse'
      : snap.state.error
        ? 'status-dot-red'
        : 'status-dot-gray';

  return (
    <div className="mobile-server-card">
      <div className="mobile-server-header">
        <span className={`status-dot ${dotClass}`} />
        <span className="mobile-server-name">{snap.serverName}</span>
        {summary && <ServerFreshness serverId={snap.serverId} status={status} />}
        {waitingCount > 0 && (
          <span className="mobile-attention-dot" />
        )}
        <div className="mobile-server-actions">
          <button
            className={`mobile-server-toggle-btn ${isEnabled ? 'active' : ''}`}
            onClick={onToggleEnabled}
            title={isEnabled ? 'Disable server' : 'Enable server'}
          >
            {isEnabled ? 'On' : 'Off'}
          </button>
          <button className="mobile-server-edit-btn" onClick={onEdit} title="Edit server">
            &#x270E;
          </button>
          <button className="mobile-server-delete-btn" onClick={onDelete} title="Delete server">
            &#x2715;
          </button>
        </div>
      </div>

      {isConnected && (
        <div className="mobile-server-action-row">
          <button
            className={`mobile-server-new-btn ${newSessionOpen ? 'active' : ''}`}
            onClick={onNewSession}
            title="New session"
          >
            +
          </button>
          <button
            className="mobile-server-tmux-btn"
            onClick={onNewProject}
            title="New project"
          >
            P
          </button>
          <button
            className="mobile-server-tmux-btn"
            onClick={onTmuxSessions}
            title="Tmux sessions"
          >
            T
          </button>
          {onRemoteCapabilities && (
            <button
              className="mobile-server-tmux-btn"
              onClick={onRemoteCapabilities}
              title="Remote capabilities & audit log"
            >
              R
            </button>
          )}
          {onConcierge && (
            <button
              className="mobile-server-tmux-btn"
              onClick={onConcierge}
              title="Concierge — fans work out across your servers"
            >
              C
            </button>
          )}
        </div>
      )}

      {!isConnected && isConnecting && !summary && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 12px' }}>
          <SkeletonSessionCard />
          <SkeletonSessionCard />
          <SkeletonSessionCard />
        </div>
      )}

      {!isConnected && !isConnecting && !summary && (
        <div className="mobile-server-status">
          {snap.state.error || 'Disconnected'}
        </div>
      )}

      {summary && sessions.length === 0 && (
        <div className="mobile-server-status">No active sessions</div>
      )}

      {/* Cached sessions stay listed (and openable) while reconnecting / offline. */}
      {summary && (() => {
        // Codex-app child chats (thread.parentId) nest under their parent.
        const threadTree = nestChildSessions(sessions);
        // Group sessions by projectPath for multi-session projects
        const groupMap = new Map<string, SessionSummary[]>();
        const groupOrder: string[] = [];
        for (const session of threadTree.topLevel) {
          const key = session.projectPath || session.name;
          if (!groupMap.has(key)) {
            groupMap.set(key, []);
            groupOrder.push(key);
          }
          groupMap.get(key)!.push(session);
        }

        return groupOrder.map((key) => {
          const groupSessions = groupMap.get(key)!;
          const showHeader = groupSessions.length > 1;
          const groupName = key.split('/').pop() || key;

          return (
            <div key={key}>
              {showHeader && (
                <div className="mobile-project-header">
                  {groupName}
                  <span className="mobile-project-count">{groupSessions.length}</span>
                </div>
              )}
              {groupSessions.map((session) => {
                const item = (s: SessionSummary) => (
                  <MobileSessionItem
                    key={s.id}
                    session={s}
                    serverId={snap.serverId}
                    onSelect={() => onSelectSession(snap.serverId, s.id)}
                    onOpenInSplit={onOpenInSplit}
                    onCloseSplit={onCloseSplit}
                    isSecondary={secondarySessionId === s.id}
                    bell={bellOf(s.id)}
                    onSetBell={setBell}
                  />
                );
                const children = threadTree.childrenOf.get(session.id);
                if (!children) return item(session);
                const collapsed = collapsedThreads.has(session.id);
                return (
                  <div key={session.id}>
                    {item(session)}
                    <button
                      className="mobile-thread-toggle"
                      onClick={() => toggleThreads(session.id)}
                      aria-expanded={!collapsed}
                    >
                      {collapsed ? '\u25B6' : '\u25BC'} {children.length} child chat{children.length === 1 ? '' : 's'}
                    </button>
                    {!collapsed && (
                      <div className="mobile-thread-children">
                        {children.map(({ session: child, depth }) => (
                          <div
                            key={child.id}
                            className="mobile-thread-child"
                            style={depth > 1 ? { marginLeft: (depth - 1) * 14 } : undefined}
                          >
                            {item(child)}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        });
      })()}
    </div>
  );
}
