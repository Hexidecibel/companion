import { ConnectionState } from '../types';
import { shownStatus } from '../services/connectionDisplay';

interface ConnectionStatusProps {
  state: ConnectionState;
}

const statusConfig: Record<ConnectionState['status'], { label: string; className: string }> = {
  connected: { label: 'Connected', className: 'badge-connected' },
  connecting: { label: 'Connecting', className: 'badge-connecting' },
  reconnecting: { label: 'Reconnecting', className: 'badge-connecting' },
  disconnected: { label: 'Disconnected', className: 'badge-disconnected' },
  error: { label: 'Error', className: 'badge-error' },
};

export function ConnectionStatus({ state }: ConnectionStatusProps) {
  // Brief reconnects (QUIET_RECONNECT_MS) keep showing as connected.
  const config = statusConfig[shownStatus(state)];
  return (
    <span className={`connection-badge ${config.className}`}>
      {config.label}
    </span>
  );
}
