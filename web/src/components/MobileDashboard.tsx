import { useState, useRef, useCallback, useEffect, useLayoutEffect, lazy, Suspense } from 'react';
import type { ServerSummary } from '../types';
import { useConnections } from '../hooks/useConnections';
import { useServers } from '../hooks/useServers';
import type { ActiveSessions } from '../hooks/useActiveSessions';
import { connectionManager } from '../services/ConnectionManager';
import { shownStatus } from '../services/connectionDisplay';
import { eventBus } from '../utils/eventBus';
import { ServerForm } from './ServerForm';
import { NewSessionPanel } from './NewSessionPanel';
import { TmuxModal } from './TmuxModal';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { HeraldLauncher } from './herald/HeraldLauncher';
import { AgentsNavButton } from './agents/AgentsNavButton';
import { SkeletonSessionCard } from './Skeleton';
import { MissionControl } from './mission/MissionControl';
import { ServerCard, ServerNotice, serversLine } from './mission/Servers';
import { menuAtButton, type MenuAt } from './mission/useTileMenu';

const NewProjectModal = lazy(() => import('./NewProjectModal').then(m => ({ default: m.NewProjectModal })));

interface MobileDashboardProps {
  summaries: Map<string, ServerSummary>;
  /** Active and Others (Dashboard shares it with the switch sheet). */
  list: ActiveSessions;
  serverNames: ReadonlyMap<string, string>;
  offline: ReadonlySet<string>;
  onSelectSession: (serverId: string, sessionId: string) => void;
  onSessionCreated?: (serverId: string, sessionName: string) => void;
  onSettings?: () => void;
  onRemoteCapabilities?: (serverId: string) => void;
  /** Open the all-sessions Agents page. */
  onOpenAgents?: () => void;
  /** A session (or the Agents page) covers the dashboard: stay mounted, keep the scroll spot. */
  hidden?: boolean;
  /** A session row was tapped (pending = a prompt waits there). */
  onOpenFromOverview: (serverId: string, sessionId: string, pending: boolean) => void;
}

/** The phone's one screen: servers we cannot reach, Active, Others, Servers. */
export function MobileDashboard({
  summaries, list, serverNames, offline, onSelectSession, onSessionCreated, onSettings, onRemoteCapabilities, onOpenAgents, hidden, onOpenFromOverview,
}: MobileDashboardProps) {
  const { snapshots } = useConnections();
  const { servers, toggleEnabled, deleteServer } = useServers();
  const [addingServer, setAddingServer] = useState(false);
  const [editingServerId, setEditingServerId] = useState<string | undefined>();
  const [deleteServerId, setDeleteServerId] = useState<string | null>(null);
  const [newSessionServerId, setNewSessionServerId] = useState<string | null>(null);
  const [newProjectServerId, setNewProjectServerId] = useState<string | null>(null);
  const [tmuxServerId, setTmuxServerId] = useState<string | null>(null);
  const [serversOpen, setServersOpen] = useState(false);
  const [newMenu, setNewMenu] = useState<MenuAt | null>(null);
  const serversRef = useRef<HTMLElement>(null);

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

  const isEnabled = (id: string) => servers.find((s) => s.id === id)?.enabled !== false;
  const nameOf = (id: string) => snapshots.find((s) => s.serverId === id)?.serverName ?? '';
  const enabled = snapshots.filter((s) => isEnabled(s.serverId));
  const connected = enabled.filter((s) => shownStatus(s.state) === 'connected');
  const away = enabled.filter((s) => shownStatus(s.state) !== 'connected');
  const empty = list.active.length + list.others.length === 0;
  // No answer yet, and none given up on: do not say that there are no sessions.
  const loading = empty && enabled.some((s) => !summaries.has(s.serverId)
    && ['connected', 'connecting', 'reconnecting'].includes(shownStatus(s.state)));

  const reconnect = (id: string) => {
    const server = servers.find((s) => s.id === id);
    if (server) connectionManager.connectServer({ ...server, enabled: true });
  };
  const showServers = () => {
    setServersOpen(true);
    // After the fold is open.
    setTimeout(() => serversRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }));
  };
  const newMenuItems: ContextMenuEntry[] = connected.length === 0
    ? [{ label: 'No server connected', onClick: () => {}, disabled: true }]
    : connected.flatMap(({ serverId, serverName }, i): ContextMenuEntry[] => {
      const where = connected.length > 1 ? ` on ${serverName}` : '';
      return [
        ...(i > 0 ? [null] : []),
        { label: `New session${where}`, onClick: () => setNewSessionServerId(serverId) },
        { label: `New project${where}`, onClick: () => setNewProjectServerId(serverId) },
      ];
    });

  return (
    <div className="mobile-dashboard" style={hidden ? { display: 'none' } : undefined} aria-hidden={hidden || undefined}>
      <header className="mobile-dashboard-header">
        <h1 className="mobile-dashboard-title">Companion</h1>
        <div className="mobile-dashboard-header-actions">
          {onOpenAgents && snapshots.length > 0 && <AgentsNavButton className="agents-nav--header" onClick={onOpenAgents} />}
          <HeraldLauncher variant="mobile" />
          {snapshots.length > 0 && (
            <button
              type="button"
              className="mobile-settings-btn mobile-new-btn"
              onClick={(e) => setNewMenu(menuAtButton(e))}
              title="New session or project"
              aria-label="New session or project"
              aria-haspopup="menu"
            >
              +
            </button>
          )}
          {onSettings && (
            <button className="mobile-settings-btn" onClick={onSettings} title="Settings" aria-label="Settings">
              &#x2699;
            </button>
          )}
        </div>
      </header>
      {newMenu && (
        <ContextMenu items={newMenuItems} position={newMenu} focusFirst={newMenu.keyboard} onClose={() => setNewMenu(null)} />
      )}

      <div className="mobile-dashboard-content" ref={contentRef} onScroll={handleContentScroll}>
        {snapshots.length === 0 && !addingServer && (
          <div className="mobile-empty-state">
            <div className="mobile-empty-icon">&#x1F4E1;</div>
            <h2 className="mobile-empty-title">No Servers</h2>
            <p className="mobile-empty-subtitle">Add a server to get started</p>
            <button className="mobile-add-server-btn" onClick={() => setAddingServer(true)}>
              + Add Server
            </button>
          </div>
        )}

        {newSessionServerId && (
          <NewSessionPanel
            serverId={newSessionServerId}
            serverName={nameOf(newSessionServerId)}
            onCreated={(sid, name) => {
              setNewSessionServerId(null);
              onSessionCreated?.(sid, name);
            }}
            onClose={() => setNewSessionServerId(null)}
          />
        )}

        {away.map((snap) => (
          <ServerNotice
            key={snap.serverId}
            snap={snap}
            summary={summaries.get(snap.serverId)}
            onReconnect={() => reconnect(snap.serverId)}
            onShow={showServers}
          />
        ))}

        {loading && (
          <div className="mission-control" aria-busy="true" aria-label="Loading sessions">
            <SkeletonSessionCard />
            <SkeletonSessionCard />
            <SkeletonSessionCard />
          </div>
        )}
        {snapshots.length > 0 && empty && !loading && (
          <div className="mission-control">
            <div className="mission-empty">
              No sessions yet.
              {connected.length > 0 && (
                <button type="button" className="mission-notice__btn" onClick={() => setNewSessionServerId(connected[0].serverId)}>
                  New session
                </button>
              )}
            </div>
          </div>
        )}
        {!empty && (
          <MissionControl summaries={summaries} list={list} serverNames={serverNames} offline={offline} onOpenSession={onOpenFromOverview} />
        )}

        {snapshots.length > 0 && (
          <section className="mission-servers" aria-label="Servers" ref={serversRef}>
            <button type="button" className="mission-fold" aria-expanded={serversOpen} onClick={() => setServersOpen(!serversOpen)}>
              <span className={`mission-fold__arrow${serversOpen ? ' mission-fold__arrow--open' : ''}`} aria-hidden="true" />
              <span className="mission-fold__label">Servers ({snapshots.length})</span>
              <span className={`mission-fold__note${away.length > 0 ? ' mission-fold__note--bad' : ''}`}>{serversLine(snapshots, isEnabled)}</span>
            </button>
            {serversOpen && (
              <div className="mission-servers__list">
                {snapshots.map((snap) => (
                  <ServerCard
                    key={snap.serverId}
                    snap={snap}
                    summary={summaries.get(snap.serverId)}
                    isEnabled={isEnabled(snap.serverId)}
                    onToggleEnabled={() => toggleEnabled(snap.serverId)}
                    onEdit={() => setEditingServerId(snap.serverId)}
                    onDelete={() => setDeleteServerId(snap.serverId)}
                    onReconnect={() => reconnect(snap.serverId)}
                    onNewSession={() => setNewSessionServerId(snap.serverId)}
                    onNewProject={() => setNewProjectServerId(snap.serverId)}
                    onTmuxSessions={() => setTmuxServerId(snap.serverId)}
                    onRemoteCapabilities={onRemoteCapabilities ? () => onRemoteCapabilities(snap.serverId) : undefined}
                  />
                ))}
                {!addingServer && (
                  <button className="mobile-add-server-inline" onClick={() => setAddingServer(true)}>
                    + Add Server
                  </button>
                )}
              </div>
            )}
          </section>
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
          serverName={nameOf(tmuxServerId)}
          onClose={() => setTmuxServerId(null)}
        />
      )}

      {deleteServerId && (
        <ConfirmDialog
          title={`Delete server "${nameOf(deleteServerId)}"?`}
          confirmLabel="Delete"
          danger
          onConfirm={() => deleteServer(deleteServerId)}
          onClose={() => setDeleteServerId(null)}
        />
      )}
    </div>
  );
}
