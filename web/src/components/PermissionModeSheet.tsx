import { useBackLayer } from '../hooks/useBackLayer';
import { PERMISSION_MODES, permissionModeLabel } from '../services/permissionModes';
import type {
  PermissionMode,
  PermissionModeResponse,
  PermissionModeState,
  SetPermissionModeResponse,
} from '../types/permissionMode';

/** Human text for a switch that did not happen (null: it did). */
export function permissionModeMessage(r: SetPermissionModeResponse | { error: string }): string | null {
  if ('error' in r) return r.error;
  if (r.outcome === 'applied' || r.outcome === 'unchanged') return null;
  if (r.message) return r.message;
  switch (r.reason) {
    case 'busy':
      return 'The session is working. Try again when this turn ends.';
    case 'prompt':
      return 'A question is open in the session. Answer it first.';
    case 'draft':
      return 'There is unsent text in the session. Send or clear it first.';
    case 'typing':
      return 'Someone is typing in the session. Try again in a moment.';
    default:
      return 'The switch did not go through.';
  }
}

interface PermissionModeSheetProps {
  state: PermissionModeState | null;
  /** null while loading. */
  options: PermissionModeResponse | null;
  /** The mode being switched to. */
  switchingTo: PermissionMode | null;
  message: string | null;
  onPick: (mode: PermissionMode) => void;
  onClose: () => void;
}

/** Permission modes of one chat; a tap switches it. */
export function PermissionModeSheet({ state, options, switchingTo, message, onPick, onClose }: PermissionModeSheetProps) {
  useBackLayer(true, onClose);
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Permissions for this chat" onClick={onClose}>
      <div className="modal-content model-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Permissions for this chat</h3>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </div>
        <div className="model-sheet-body">
          {message && (
            <div className="model-sheet-message" role="status">
              {message}
            </div>
          )}
          {!options && !message && <div className="model-sheet-note">Loading modes...</div>}
          {options && (
            <div className="model-sheet-options">
              {options.options.map((o) => {
                const current = o.mode === state?.mode;
                return (
                  <button
                    key={o.mode}
                    type="button"
                    className={`model-sheet-option permission-mode-option${current ? ' selected' : ''}`}
                    aria-pressed={current}
                    disabled={current || !options.canSwitch || !!o.unavailable || !!switchingTo}
                    onClick={() => onPick(o.mode)}
                  >
                    <span className="permission-mode-option-text">
                      <span>{permissionModeLabel(o.mode)}</span>
                      <span className="permission-mode-option-desc">{PERMISSION_MODES[o.mode]?.description}</span>
                      {o.unavailable && !current && (
                        <span className="permission-mode-option-reason">{o.unavailable}</span>
                      )}
                    </span>
                    {current && <span className="model-sheet-current">current</span>}
                    {o.mode === switchingTo && <span className="permission-mode-option-reason">Switching...</span>}
                  </button>
                );
              })}
            </div>
          )}
          {options?.note && <div className="model-sheet-note">{options.note}</div>}
        </div>
      </div>
    </div>
  );
}
