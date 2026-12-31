/** Servers on the phone: a notice on top for each one we cannot reach, and the fold with all of them at the end. */
import { useEffect, useState } from 'react';
import type { ServerSummary } from '../../types';
import type { ConnectionSnapshot } from '../../services/ConnectionManager';
import { shownStatus } from '../../services/connectionDisplay';
import { ServerFreshness } from '../ServerFreshness';

/** A reconnect that takes less than this is not worth moving the list for. */
export const NOTICE_AFTER_MS = 3000;

const isTrying = (status: string) => status === 'connecting' || status === 'reconnecting';

export function ServerNotice({ snap, summary, onReconnect, onShow }: {
  snap: ConnectionSnapshot;
  summary: ServerSummary | undefined;
  onReconnect: () => void;
  onShow: () => void;
}) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), NOTICE_AFTER_MS);
    return () => clearTimeout(t);
  }, []);
  if (!late) return null;
  const status = shownStatus(snap.state);
  const trying = isTrying(status);
  return (
    <div className="mission-notice" role="status">
      <button type="button" className="mission-notice__text" onClick={onShow}>
        <span className="mission-notice__title">
          <span className="mission-notice__name">{snap.serverName}</span>
          {summary ? <ServerFreshness serverId={snap.serverId} status={status} /> : <span>{trying ? 'Connecting' : 'Offline'}</span>}
        </span>
        <span className="mission-notice__detail">
          {snap.state.error || (summary ? 'Its sessions below may be out of date.' : 'Its sessions are not in this list.')}
        </span>
      </button>
      {!trying && <button type="button" className="mission-notice__btn" onClick={onReconnect}>Reconnect</button>}
    </div>
  );
}

export interface ServerCardProps {
  snap: ConnectionSnapshot;
  summary: ServerSummary | undefined;
  isEnabled: boolean;
  onToggleEnabled: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReconnect: () => void;
  onNewSession: () => void;
  onNewProject: () => void;
  onTmuxSessions: () => void;
  onRemoteCapabilities?: () => void;
}

export function ServerCard({
  snap, summary, isEnabled, onToggleEnabled, onEdit, onDelete, onReconnect, onNewSession, onNewProject, onTmuxSessions, onRemoteCapabilities,
}: ServerCardProps) {
  // Displayed status: a reconnect that finishes within QUIET_RECONNECT_MS never flashes.
  const status = shownStatus(snap.state);
  const connected = status === 'connected';
  const count = summary?.sessions.length ?? 0;
  const dot = !isEnabled ? 'status-dot-gray'
    : connected ? 'status-dot-green'
      : isTrying(status) ? 'status-dot-blue status-dot-pulse'
        : snap.state.error ? 'status-dot-red' : 'status-dot-gray';
  const line = !isEnabled ? 'Turned off'
    : connected ? (summary ? `${count || 'No'} session${count === 1 ? '' : 's'}` : 'Loading sessions')
      : snap.state.error || (isTrying(status) ? 'Connecting' : 'Disconnected');

  return (
    <div className="mobile-server-card">
      <div className="mobile-server-header">
        <span className={`status-dot ${dot}`} />
        <span className="mobile-server-name">{snap.serverName}</span>
        <div className="mobile-server-actions">
          <button className={`mobile-server-toggle-btn ${isEnabled ? 'active' : ''}`} onClick={onToggleEnabled} aria-pressed={isEnabled} title={isEnabled ? 'Disable server' : 'Enable server'}>
            {isEnabled ? 'On' : 'Off'}
          </button>
          <button className="mobile-server-edit-btn" onClick={onEdit} title="Edit server" aria-label="Edit server">&#x270E;</button>
          <button className="mobile-server-delete-btn" onClick={onDelete} title="Delete server" aria-label="Delete server">&#x2715;</button>
        </div>
      </div>
      <div className="mobile-server-status">
        {line}
        {summary && isEnabled && <ServerFreshness serverId={snap.serverId} status={status} />}
      </div>
      {connected && isEnabled && (
        <div className="mobile-server-action-row">
          <button className="mobile-server-tmux-btn" onClick={onNewSession}>New session</button>
          <button className="mobile-server-tmux-btn" onClick={onNewProject}>New project</button>
          <button className="mobile-server-tmux-btn" onClick={onTmuxSessions}>Tmux sessions</button>
          {onRemoteCapabilities && (
            <button className="mobile-server-tmux-btn" onClick={onRemoteCapabilities}>Remote access and log</button>
          )}
        </div>
      )}
      {!connected && isEnabled && !isTrying(status) && (
        <div className="mobile-server-action-row">
          <button className="mobile-server-tmux-btn" onClick={onReconnect}>Reconnect</button>
        </div>
      )}
    </div>
  );
}

/** "2 connected, 1 offline, 1 off" */
export function serversLine(snapshots: readonly ConnectionSnapshot[], isEnabled: (serverId: string) => boolean): string {
  const on = snapshots.filter((s) => isEnabled(s.serverId));
  const connected = on.filter((s) => shownStatus(s.state) === 'connected').length;
  const away = on.length - connected;
  const off = snapshots.length - on.length;
  return [connected && `${connected} connected`, away && `${away} offline`, off && `${off} off`].filter(Boolean).join(', ');
}
