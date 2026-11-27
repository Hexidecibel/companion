import { connectionManager } from './ConnectionManager';

/**
 * Tells each daemon which of its sessions this client has on screen and
 * whether the app is visible and focused (WS client_presence). The daemon
 * sends no push for a session someone is looking at and cancels a scheduled
 * push when it is opened. Re-sent on every change and after a reconnect.
 */

export interface ViewedSession {
  serverId: string;
  sessionId: string;
}

export interface PresencePayload {
  sessionId: string | null;
  sessionIds: string[];
  visible: boolean;
}

let viewed: ViewedSession[] = [];
/** serverId -> last payload sent on the current socket (cleared while disconnected). */
const lastSent = new Map<string, string>();
let installed = false;

export function appVisible(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.visibilityState !== 'visible') return false;
  return typeof document.hasFocus !== 'function' || document.hasFocus();
}

export function presenceFor(serverId: string, list: ViewedSession[], visible: boolean): PresencePayload {
  const ids = list.filter((v) => v.serverId === serverId).map((v) => v.sessionId);
  return { sessionId: ids[0] ?? null, sessionIds: ids, visible: visible && ids.length > 0 };
}

function sync(): void {
  const visible = appVisible();
  for (const snap of connectionManager.getSnapshots()) {
    const conn = connectionManager.getConnection(snap.serverId);
    if (!conn || !conn.isConnected()) {
      lastSent.delete(snap.serverId);
      continue;
    }
    const payload = presenceFor(snap.serverId, viewed, visible);
    const key = JSON.stringify(payload);
    // Nothing on screen and nothing told yet: stay quiet.
    if (lastSent.get(snap.serverId) === key) continue;
    if (!lastSent.has(snap.serverId) && !payload.sessionId) {
      lastSent.set(snap.serverId, key);
      continue;
    }
    lastSent.set(snap.serverId, key);
    conn.send({ type: 'client_presence', payload }).catch(() => lastSent.delete(snap.serverId));
  }
}

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  // focus/blur fire before hasFocus() settles on some engines: re-check next tick.
  const later = () => setTimeout(sync, 0);
  document.addEventListener('visibilitychange', later);
  window.addEventListener('focus', later);
  window.addEventListener('blur', later);
  window.addEventListener('pageshow', later);
  window.addEventListener('pagehide', later);
  // Reconnects and new servers.
  connectionManager.onChange(sync);
  try {
    import('@tauri-apps/api/event')
      .then(({ listen }) => {
        for (const ev of ['tauri://resume', 'tauri://app-resume', 'tauri://pause', 'tauri://focus', 'tauri://blur']) {
          listen(ev, later).catch(() => {});
        }
      })
      .catch(() => {});
  } catch {
    // non-Tauri environment
  }
}

/** The sessions on screen right now (main + split); [] when none. */
export function setPresenceSessions(list: ViewedSession[]): void {
  install();
  viewed = list.map(({ serverId, sessionId }) => ({ serverId, sessionId }));
  sync();
}
