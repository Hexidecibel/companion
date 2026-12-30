import { PermissionModeSheet } from './PermissionModeSheet';
import { usePermissionModeControl } from '../hooks/usePermissionModeControl';
import type { PermissionModeState } from '../types/permissionMode';

interface PermissionModeChipProps {
  serverId: string | null;
  sessionId: string | null;
  /** From the session summary (newer daemons). */
  mode?: PermissionModeState;
}

/** Header chip: the session's live permission mode; tap to switch it. */
export function PermissionModeChip(props: PermissionModeChipProps) {
  // Another chat starts from scratch: no state, sheet or late answer carries over.
  return <Chip key={`${props.serverId}:${props.sessionId}`} {...props} />;
}

function Chip({ serverId, sessionId, mode }: PermissionModeChipProps) {
  const c = usePermissionModeControl(serverId, sessionId, mode);
  if (!c.available) return null;
  return (
    <>
      <button
        type="button"
        className={`session-model-chip session-mode-chip${c.switching ? ' pending' : ''}`}
        title={c.title}
        aria-label={c.title}
        onClick={c.open}
      >
        <span className="session-model-chip-text">{c.label ?? 'Mode'}</span>
        {c.switching && <span className="session-model-chip-dot" aria-hidden="true" />}
      </button>
      {c.sheet && <PermissionModeSheet {...c.sheet} />}
    </>
  );
}
