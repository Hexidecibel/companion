/**
 * The daemon's own secrets, by environment variable name. One list: the
 * secrets file loader (setup/secrets.ts) accepts exactly these keys, and
 * nothing the daemon starts on the user's behalf (tmux servers, and through
 * them every coding session) may inherit them. A session that inherited
 * ANTHROPIC_API_KEY would silently use it instead of its claude.ai login.
 *
 * docker/start-daemon.sh repeats the names (it runs before node); a test keeps
 * the two in step.
 */
export const DAEMON_SECRET_NAMES = [
  'ANTHROPIC_API_KEY',
  'HERALD_LLM_API_KEY',
  'APNS_KEY_P8',
  'APNS_KEY_ID',
  'APNS_TEAM_ID',
  'APNS_TOPIC',
] as const;

/**
 * Names a user may also set on purpose in their own tmux: removed from a
 * running server only when the value is the daemon's. All others mean nothing
 * outside the daemon and are always removed.
 */
export const USER_SETTABLE_SECRET_NAMES: ReadonlySet<string> = new Set(['ANTHROPIC_API_KEY']);

/** A copy of `env` without the daemon's secrets; `env` itself is never changed. */
export function withoutDaemonSecrets(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out = { ...env };
  for (const name of DAEMON_SECRET_NAMES) delete out[name];
  return out;
}
