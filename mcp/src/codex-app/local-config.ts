/**
 * Which daemon the codex-app MCP server talks to: the LOCAL Companion daemon
 * on 127.0.0.1, read from its own config.json (so no token goes into the
 * Codex config.toml). Overrides: COMPANION_DAEMON_HOST / _PORT / _TOKEN /
 * _TLS, or COMPANION_MCP_SERVER=<name> to use an mcp-servers.json entry.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ServerConfig } from '../config';

interface RawListener {
  port?: unknown;
  token?: unknown;
  tls?: unknown;
  remote_capabilities?: { enabled?: unknown; dispatch?: { enabled?: unknown } | unknown };
}

export function daemonConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.COMPANION_CONFIG || env.CONFIG_PATH || path.join(os.homedir(), '.companion', 'config.json');
}

const dispatchOn = (l: RawListener): boolean => {
  const rc = l.remote_capabilities;
  if (!rc || rc.enabled !== true) return false;
  const d = rc.dispatch as { enabled?: unknown } | boolean | undefined;
  return d === true || (typeof d === 'object' && d !== null && d.enabled === true);
};

/** Picks the listener: the first with dispatch enabled (create_thread needs it), else the first. */
export function pickListener(raw: Record<string, unknown>): { port: number; token: string; tls: boolean } | null {
  const listeners: RawListener[] = Array.isArray(raw.listeners)
    ? (raw.listeners as RawListener[])
    : [{ port: raw.port ?? 9877, token: raw.token, tls: raw.tls, remote_capabilities: raw.remote_capabilities as RawListener['remote_capabilities'] }];
  const usable = listeners.filter((l) => typeof l.token === 'string' && l.token);
  const l = usable.find(dispatchOn) ?? usable[0];
  if (!l) return null;
  const port = typeof l.port === 'number' ? l.port : Number(l.port) || 9877;
  return { port, token: l.token as string, tls: l.tls === true };
}

export function resolveLocalDaemon(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (p: string) => string = (p) => fs.readFileSync(p, 'utf-8'),
  mcpServers?: () => ServerConfig[]
): ServerConfig {
  if (env.COMPANION_MCP_SERVER && mcpServers) {
    const hit = mcpServers().find((s) => s.name === env.COMPANION_MCP_SERVER);
    if (!hit) throw new Error(`COMPANION_MCP_SERVER=${env.COMPANION_MCP_SERVER} is not in mcp-servers.json`);
    return hit;
  }
  let picked: { port: number; token: string; tls: boolean } | null = null;
  const cfgPath = daemonConfigPath(env);
  try {
    picked = pickListener(JSON.parse(readFile(cfgPath)) as Record<string, unknown>);
  } catch {
    picked = null;
  }
  const token = env.COMPANION_DAEMON_TOKEN || picked?.token;
  if (!token) {
    throw new Error(`No daemon token: ${cfgPath} has no listener token and COMPANION_DAEMON_TOKEN is unset`);
  }
  const port = env.COMPANION_DAEMON_PORT ? Number(env.COMPANION_DAEMON_PORT) : picked?.port ?? 9877;
  return {
    name: 'local',
    host: env.COMPANION_DAEMON_HOST || '127.0.0.1',
    port,
    token,
    useTls: env.COMPANION_DAEMON_TLS ? env.COMPANION_DAEMON_TLS === '1' || env.COMPANION_DAEMON_TLS === 'true' : picked?.tls ?? false,
  };
}
