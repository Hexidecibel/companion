import { Server, ConnectionState } from '../types';
import { ServerConnection } from './ServerConnection';
import { nativePlatform } from '../utils/platform';

/**
 * How long the app must have been hidden before a resume replaces live
 * sockets outright instead of probing them. Mobile OSes cut a backgrounded
 * app's network within seconds, so there 3 s is enough to assume the socket is
 * dead. A desktop browser keeps background sockets alive (it still answers the
 * daemon's native pings), so a plain tab switch must not cost a reconnect plus
 * refetch: there only a long absence (likely sleep) forces it.
 */
export const RESUME_STALE_MOBILE_MS = 3000;
export const RESUME_STALE_DESKTOP_MS = 60_000;

export function resumeStaleAfterMs(): number {
  let platform: string = 'browser';
  try {
    platform = nativePlatform();
  } catch {
    // ignore
  }
  if (platform === 'android' || platform === 'ios') return RESUME_STALE_MOBILE_MS;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (platform === 'browser' && /android|iphone|ipad|ipod/i.test(ua)) return RESUME_STALE_MOBILE_MS;
  return RESUME_STALE_DESKTOP_MS;
}

export interface ConnectionSnapshot {
  serverId: string;
  serverName: string;
  state: ConnectionState;
  gitEnabled: boolean;
}

type ChangeHandler = (snapshots: ConnectionSnapshot[]) => void;

/**
 * Sanitize a server display name into a safe MCP server name:
 * lowercase, spaces -> hyphens, strip anything other than [a-z0-9_-].
 */
function sanitizeMcpServerName(name: string): string {
  const safe = name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return safe || 'server';
}

export class ConnectionManager {
  private connections: Map<string, ServerConnection> = new Map();
  private changeHandlers: Set<ChangeHandler> = new Set();
  private cleanupFns: Map<string, () => void> = new Map();
  private lastKick = 0;
  /** When the page/app was last hidden (Date.now()), null while visible. */
  private hiddenAt: number | null = null;

  constructor() {
    // Reconnect dropped connections when app returns from background.
    // iOS WebView (Tauri/iPad) doesn't reliably fire `visibilitychange` on
    // resume from suspension, so wire up multiple resume signals.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.onResume();
      } else {
        this.markHidden();
      }
    });

    // pageshow fires on iOS BFCache restore even when visibilitychange doesn't.
    window.addEventListener('pageshow', (e: PageTransitionEvent) => {
      if (e.persisted || document.visibilityState === 'visible') {
        this.onResume();
      }
    });
    window.addEventListener('pagehide', () => this.markHidden());

    // Backup signals: window focus and network restoration.
    window.addEventListener('focus', () => this.onResume());
    window.addEventListener('online', () => this.kickReconnects());

    // Tauri 2 mobile resume hook (best-effort, no-op outside Tauri).
    // The dynamic import + nested .catch() ensures this never breaks the
    // browser/desktop builds if the package or events aren't available.
    try {
      import('@tauri-apps/api/event')
        .then(({ listen }) => {
          listen('tauri://resume', () => this.onResume()).catch(() => {});
          listen('tauri://app-resume', () => this.onResume()).catch(() => {});
        })
        .catch(() => {});
    } catch {
      // ignore — non-Tauri environment
    }
  }

  private markHidden(): void {
    if (this.hiddenAt === null) this.hiddenAt = Date.now();
  }

  /**
   * The app is visible again. After a long enough absence (resumeStaleAfterMs)
   * every live socket is replaced right away (a backgrounded mobile app's
   * socket is almost always dead even though it reads OPEN, and probing it
   * would take up to the dead-socket timeout); after a short blip, just probe
   * (kickReconnects). Only the first resume signal of a burst sees hiddenAt.
   */
  private onResume(): void {
    const hiddenAt = this.hiddenAt;
    this.hiddenAt = null;
    const hiddenMs = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    if (hiddenMs < resumeStaleAfterMs()) {
      this.kickReconnects();
      return;
    }
    this.lastKick = Date.now();
    for (const conn of this.connections.values()) {
      if (conn.getServer().enabled === false) continue;
      conn.resumeAfterHidden(hiddenMs);
    }
  }

  /**
   * Iterate connections and reconnect any enabled, non-connected server.
   * Throttled to 500ms to dedupe near-simultaneous resume signals
   * (visibilitychange + focus + pageshow can all fire on the same resume).
   */
  private kickReconnects(): void {
    const now = Date.now();
    if (now - this.lastKick < 500) return;
    this.lastKick = now;

    for (const conn of this.connections.values()) {
      if (conn.getServer().enabled === false) continue;
      // Connected: probe for a post-resume zombie. Otherwise retry now, unless a
      // fresh connect is already in flight ('reconnecting' is also the status of
      // an in-flight attempt), without resetting the backoff (ServerConnection.kick).
      conn.kick();
    }
  }

  connectServer(server: Server): void {
    let conn = this.connections.get(server.id);
    if (conn) {
      conn.updateServerConfig(server);
      if (server.enabled !== false && !conn.isConnected()) {
        conn.connect();
      }
      return;
    }

    conn = new ServerConnection(server);

    const unsub = conn.onStateChange(() => {
      this.notifyChange();
    });
    this.cleanupFns.set(server.id, unsub);

    this.connections.set(server.id, conn);

    if (server.enabled !== false) {
      conn.connect();
    }

    this.notifyChange();
  }

  connectAll(servers: Server[]): void {
    // Remove connections for servers no longer in the list
    for (const id of this.connections.keys()) {
      if (!servers.find((s) => s.id === id)) {
        this.disconnectServer(id);
      }
    }

    for (const server of servers) {
      this.connectServer(server);
    }
  }

  disconnectServer(serverId: string): void {
    const conn = this.connections.get(serverId);
    if (conn) {
      conn.disconnect();
      this.connections.delete(serverId);
      const cleanup = this.cleanupFns.get(serverId);
      if (cleanup) {
        cleanup();
        this.cleanupFns.delete(serverId);
      }
      this.notifyChange();
    }
  }

  disconnectAll(): void {
    for (const [id, conn] of this.connections) {
      conn.disconnect();
      const cleanup = this.cleanupFns.get(id);
      if (cleanup) cleanup();
    }
    this.connections.clear();
    this.cleanupFns.clear();
    this.notifyChange();
  }

  getConnection(serverId: string): ServerConnection | undefined {
    return this.connections.get(serverId);
  }

  getSnapshots(): ConnectionSnapshot[] {
    const snapshots: ConnectionSnapshot[] = [];
    for (const conn of this.connections.values()) {
      snapshots.push({
        serverId: conn.serverId,
        serverName: conn.getServer().name,
        state: conn.getState(),
        gitEnabled: conn.gitEnabled,
      });
    }
    return snapshots;
  }

  /**
   * Derive the server list the daemon needs to bootstrap the concierge's MCP
   * config. One entry per connected daemon. The element shape MUST equal the
   * `concierge_open` / `concierge_sync_mcp` `servers[]` contract:
   *   { name, host, port, token, useTls, trustedNetwork?, certFingerprint? }
   * The `name` is the display name sanitized to a safe MCP server name
   * (lowercase, spaces -> hyphens).
   */
  getServersForMcpBootstrap(): Array<{
    name: string;
    host: string;
    port: number;
    token: string;
    useTls: boolean;
    trustedNetwork?: boolean;
    certFingerprint?: string;
  }> {
    const result: Array<{
      name: string;
      host: string;
      port: number;
      token: string;
      useTls: boolean;
      trustedNetwork?: boolean;
      certFingerprint?: string;
    }> = [];

    for (const snap of this.getSnapshots()) {
      const conn = this.connections.get(snap.serverId);
      if (!conn) continue;
      const server = conn.getServer();
      result.push({
        name: sanitizeMcpServerName(server.name),
        host: server.host,
        port: server.port,
        token: server.token,
        useTls: server.useTls,
        certFingerprint: server.certFingerprint,
      });
    }

    return result;
  }

  getConnectedCount(): number {
    let count = 0;
    for (const conn of this.connections.values()) {
      if (conn.isConnected()) count++;
    }
    return count;
  }

  getTotalCount(): number {
    return this.connections.size;
  }

  onChange(handler: ChangeHandler): () => void {
    this.changeHandlers.add(handler);
    return () => this.changeHandlers.delete(handler);
  }

  private notifyChange(): void {
    const snapshots = this.getSnapshots();
    this.changeHandlers.forEach((handler) => {
      try {
        handler(snapshots);
      } catch (error) {
        console.error('ConnectionManager change handler error:', error);
      }
    });
  }
}

export const connectionManager = new ConnectionManager();
