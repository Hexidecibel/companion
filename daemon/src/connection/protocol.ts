// --- connection protocol v1 ---
/**
 * Connection diagnostics, so the daemon journal explains every drop.
 * Mirrored byte for byte by web/src/types/connection.ts.
 *
 * - `authenticate` may carry `payload.clientInfo` (ClientInfo): which app and
 *   device this socket belongs to. Optional; older clients omit it.
 * - `client_reconnect_reason` (fire-and-forget, payload ClientReconnectReason,
 *   no response): sent once right after a client re-authenticates following
 *   a drop, saying why its previous socket went away. Older daemons answer
 *   "Unknown message type", which the client ignores.
 */

export interface ClientInfo {
  /** 'browser' | 'desktop' | 'android' | 'ios'. */
  platform?: string;
  /** App / web bundle version. */
  appVersion?: string;
  /** Human device label (e.g. "Pixel 8", "Chrome on Linux"). */
  deviceLabel?: string;
}

/**
 * What ended the previous socket:
 * - onclose: the browser reported the close (see closeCode / wasClean);
 * - pong-timeout: the client heard nothing for too long and dropped it;
 * - resume-stale: the app came back after being hidden and replaced it;
 * - other: connect / auth timeout, config change, anything else.
 */
export type ReconnectTrigger = 'onclose' | 'pong-timeout' | 'resume-stale' | 'other';

export interface ClientReconnectReason {
  trigger: ReconnectTrigger;
  /** CloseEvent.code (trigger onclose). */
  closeCode?: number;
  /** CloseEvent.wasClean (trigger onclose). */
  wasClean?: boolean;
  /** How long nothing had arrived on the old socket when it was dropped. */
  silentMs?: number;
  /** trigger resume-stale: how long the app had been hidden. */
  hiddenMs?: number;
  /** From the drop to this re-authentication. */
  downMs?: number;
  /** Connect attempts it took (1 = the first retry worked). */
  attempts?: number;
  /** Short free-form detail (e.g. the close reason). */
  detail?: string;
}
// --- end connection protocol ---
