// --- permission mode protocol v1 ---
/**
 * Per-session Claude Code permission mode. Mirrored byte for byte by
 * web/src/types/permissionMode.ts.
 *
 * Requests: `get_permission_mode` (PermissionModeRequest) -> `permission_mode`
 * (PermissionModeResponse); `set_session_permission_mode`
 * (SetPermissionModeRequest) -> `session_permission_mode_set`
 * (SetPermissionModeResponse).
 * Event `session_permission_mode` (PermissionModeEvent) when a session's mode
 * changes. Optional fields elsewhere: `permissionMode` on create_tmux_session,
 * scaffold_open_session and remote_dispatch (a PermissionMode, or 'default' =
 * no launch flag); `permissionMode` (PermissionModeState) on summary sessions.
 */

export type PermissionMode = 'bypassPermissions' | 'auto' | 'acceptEdits' | 'plan' | 'manual';

/** Where the current state came from, most trusted first. */
export type PermissionModeSource = 'pane' | 'transcript' | 'launch';

export interface PermissionModeState {
  mode: PermissionMode;
  source: PermissionModeSource;
}

export interface PermissionModeOption {
  mode: PermissionMode;
  /** Set when this session cannot switch to the mode: why (shown to the user). */
  unavailable?: string;
}

/** No sessionId = the launch choices of a new Claude session (current is null). */
export interface PermissionModeRequest {
  sessionId?: string;
}

export interface PermissionModeResponse {
  current: PermissionModeState | null;
  options: PermissionModeOption[];
  /** False for Codex sessions (their mode is a launch flag). */
  canSwitch: boolean;
  note?: string;
}

export interface SetPermissionModeRequest {
  sessionId: string;
  mode: PermissionMode;
}

export type SetPermissionModeOutcome = 'applied' | 'unchanged' | 'refused' | 'not_applied';

export type SetPermissionModeReason =
  | 'busy'
  | 'prompt'
  | 'draft'
  | 'typing'
  | 'unavailable'
  | 'unsupported'
  | 'not_verified'
  | 'no_session'
  | 'invalid';

export interface SetPermissionModeResponse {
  outcome: SetPermissionModeOutcome;
  reason?: SetPermissionModeReason;
  /** A human explanation. */
  message?: string;
  /** The mode the session is really in afterwards. */
  state?: PermissionModeState | null;
}

/** Global event (payload PermissionModeEvent). */
export const PERMISSION_MODE_EVENT = 'session_permission_mode';

export interface PermissionModeEvent {
  sessionId: string;
  state: PermissionModeState | null;
}
// --- end permission mode protocol ---
