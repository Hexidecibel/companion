import { PERMISSION_MODES, permissionModeLabel } from '../services/permissionModes';
import type { PermissionMode, PermissionModeOption } from '../types/permissionMode';

interface PermissionModePickerProps {
  /** From the daemon (useLaunchPermissionMode). */
  options: PermissionModeOption[];
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
  disabled?: boolean;
  className?: string;
}

/** Permission mode for a new Claude session. */
export function PermissionModePicker({ options, value, onChange, disabled, className }: PermissionModePickerProps) {
  // A remembered mode the daemon no longer offers stays visible instead of turning into another one.
  const rows = options.some((o) => o.mode === value)
    ? options
    : [...options, { mode: value, unavailable: 'Not available on this server' }];
  const selected = rows.find((o) => o.mode === value);
  return (
    <div className={`new-session-agent-row new-session-mode-row${className ? ` ${className}` : ''}`}>
      <span className="new-session-agent-label">Permissions</span>
      <select
        className="new-session-model-select"
        aria-label="Permission mode for the new session"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as PermissionMode)}
      >
        {rows.map((o) => (
          <option key={o.mode} value={o.mode} disabled={!!o.unavailable}>
            {permissionModeLabel(o.mode)}
          </option>
        ))}
      </select>
      <span className="new-session-mode-desc">
        {selected?.unavailable ?? PERMISSION_MODES[value]?.description}
      </span>
    </div>
  );
}
