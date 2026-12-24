import type { PermissionMode, PermissionModeOption, PermissionModeResponse } from '../types/permissionMode';

interface ModeText {
  label: string;
  /** For the narrow phone row. */
  short: string;
  description: string;
}

/** Display order and wording of Claude Code's permission modes. */
export const PERMISSION_MODES: Record<PermissionMode, ModeText> = {
  bypassPermissions: { label: 'Bypass', short: 'Bypass', description: 'Runs everything without asking.' },
  auto: {
    label: 'Auto',
    short: 'Auto',
    description: 'Runs on its own; a safety check reviews each action and blocks risky ones.',
  },
  acceptEdits: { label: 'Accept edits', short: 'Edits', description: 'Edits files without asking; asks before most commands.' },
  plan: { label: 'Plan', short: 'Plan', description: 'Reads and plans only; changes nothing until you approve.' },
  manual: { label: 'Ask first', short: 'Ask', description: 'Asks before edits and commands.' },
};

export function permissionModeLabel(mode: PermissionMode): string {
  return PERMISSION_MODES[mode]?.label ?? mode;
}

/** A daemon from before the permission mode protocol. */
export function isUnknownRequest(error: string | undefined): boolean {
  return /unknown message type/i.test(error ?? '');
}

const key = (serverId: string) => `new-session-permission-mode:${serverId}`;

/** Last mode picked for new Claude sessions on this server (default: bypass). */
export function readStoredLaunchMode(serverId: string): PermissionMode {
  try {
    const raw = localStorage.getItem(key(serverId));
    if (raw && Object.prototype.hasOwnProperty.call(PERMISSION_MODES, raw)) return raw as PermissionMode;
  } catch {
    // ignore
  }
  return 'bypassPermissions';
}

export function writeStoredLaunchMode(serverId: string, mode: PermissionMode) {
  try {
    localStorage.setItem(key(serverId), mode);
  } catch {
    // ignore
  }
}

interface Requester {
  sendRequest: (type: string, payload?: unknown) => Promise<{ success: boolean; payload?: unknown; error?: string }>;
}

export type LaunchModes =
  | { status: 'supported'; options: PermissionModeOption[] }
  /** The daemon answered, but does not know permission modes. */
  | { status: 'unsupported' }
  /** No answer: support is unknown. */
  | { status: 'failed' };

/** The modes a new Claude session can start in; doubles as the support check. */
export async function fetchLaunchModes(conn: Requester): Promise<LaunchModes> {
  try {
    const r = await conn.sendRequest('get_permission_mode', {});
    const options = (r.payload as PermissionModeResponse | undefined)?.options;
    if (!r.success || !Array.isArray(options) || options.length === 0) return { status: 'unsupported' };
    return { status: 'supported', options };
  } catch {
    return { status: 'failed' };
  }
}

/**
 * Why a new session must not be started in `mode` right now (null: go ahead).
 * A daemon that does not know a mode ignores it and starts in bypass, so every
 * mode except bypass is checked right before the launch request.
 */
export async function launchModeError(conn: Requester, mode: PermissionMode | undefined): Promise<string | null> {
  if (!mode || mode === 'bypassPermissions') return null;
  const label = permissionModeLabel(mode);
  const modes = await fetchLaunchModes(conn);
  if (modes.status === 'failed') return `Could not check that this server can start a chat in ${label} mode. Try again.`;
  const option = modes.status === 'supported' ? modes.options.find((o) => o.mode === mode) : undefined;
  if (option && !option.unavailable) return null;
  return `This server cannot start a chat in ${label} mode${option?.unavailable ? `: ${option.unavailable}` : '.'}`;
}
