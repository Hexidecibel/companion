import { useState } from 'react';
import { useSessionPermissionMode } from '../hooks/useSessionPermissionMode';
import { PERMISSION_MODES, permissionModeLabel } from '../services/permissionModes';
import type { PermissionMode, PermissionModeState } from '../types/permissionMode';
import { PermissionModeSheet, permissionModeMessage } from './PermissionModeSheet';

interface PermissionModeChipProps {
  serverId: string | null;
  sessionId: string | null;
  /** From the session summary (newer daemons). */
  mode?: PermissionModeState;
  /** Short text, for the phone row. */
  compact?: boolean;
}

/** Header chip: the session's live permission mode; tap to switch it. */
export function PermissionModeChip(props: PermissionModeChipProps) {
  // Another chat starts from scratch: no state, sheet or late answer carries over.
  return <Chip key={`${props.serverId}:${props.sessionId}`} {...props} />;
}

function Chip({ serverId, sessionId, mode, compact }: PermissionModeChipProps) {
  const m = useSessionPermissionMode(serverId, sessionId, mode);
  const [open, setOpen] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<PermissionMode | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Older daemons never report a mode: stay hidden.
  if (!m.supported || !sessionId || (!m.state && !mode && !open)) return null;

  const openSheet = async () => {
    setOpen(true);
    setMessage(null);
    const error = await m.loadOptions();
    if (error) setMessage(error);
  };

  const pick = async (next: PermissionMode) => {
    setSwitchingTo(next);
    setMessage(null);
    const text = permissionModeMessage(await m.setMode(next));
    setSwitchingTo(null);
    setMessage(text);
    // Also when the sheet was closed meanwhile: the switch asked for did not happen.
    setOpen(!!text);
  };

  const label = m.state ? permissionModeLabel(m.state.mode) : 'unknown';
  const text = m.state ? (compact ? (PERMISSION_MODES[m.state.mode]?.short ?? label) : label) : 'Mode';
  const title = switchingTo
    ? `Permission mode: ${label}. Switching to ${permissionModeLabel(switchingTo)}.`
    : `Permission mode: ${label} (this chat). Tap to change.`;
  return (
    <>
      <button
        type="button"
        className={`session-model-chip session-mode-chip${switchingTo ? ' pending' : ''}`}
        title={title}
        aria-label={title}
        onClick={() => void openSheet()}
      >
        <span className="session-model-chip-text">{text}</span>
        {switchingTo && <span className="session-model-chip-dot" aria-hidden="true" />}
      </button>
      {open && (
        <PermissionModeSheet
          state={m.state}
          options={m.options}
          switchingTo={switchingTo}
          message={message}
          onPick={(next) => void pick(next)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
