import { Server, ConnectionState, WebSocketMessage, WebSocketResponse } from '../types';
import type { ClientReconnectReason } from '../types/connection';
import { clientInfo } from './clientInfo';

type MessageHandler = (message: WebSocketResponse) => void;
type StateChangeHandler = (state: ConnectionState) => void;
type ReconnectHandler = () => void;

const MAX_RECONNECT_ATTEMPTS = Infinity;
const INITIAL_RECONNECT_DELAY = 1000;
const MAX_RECONNECT_DELAY = 30000;
// Liveness. ANY inbound message is proof of life (pong, broadcast, response).
// A socket is declared dead when nothing has arrived for DEAD_SILENCE AND the
// latest ping has gone unanswered for at least PONG_TIMEOUT: the second rule
// keeps throttled / frozen timers (hidden desktop tab, suspended app) from
// killing a healthy socket just because no ping went out for a while.
// Detection: 40-45 s after the link went silent (was up to 120 s).
export const PING_INTERVAL = 15000;
export const PONG_TIMEOUT = 20000;
const MAX_MISSED_PONGS = 2;
export const DEAD_SILENCE = PONG_TIMEOUT * MAX_MISSED_PONGS;
const LIVENESS_TICK = 5000;
/**
 * After a previously-live connection drops (or the app resumes) the UI keeps
 * showing it as connected this long (ConnectionState.quietUntil): most
 * reconnects finish well within it, so "Reconnecting" only shows when the
 * connection is really not coming back right away.
 */
export const QUIET_RECONNECT_MS = 2000;
const CONNECTION_TIMEOUT = 10000;
// Minimum continuous uptime before the reconnect backoff counter is reset to 0.
// A link that flaps faster than this keeps its accumulated attempts so the
// exponential backoff actually widens instead of resetting every reconnect.
const STABLE_UPTIME = 30000;
// A resume/focus kick never retries the same connection more often than this.
const MIN_KICK_GAP = 2000;

export class ServerConnection {
  readonly serverId: string;
  private ws: WebSocket | null = null;
  private server: Server;
  private _isLocal = false;
  private _gitEnabled = true;
  /** From the auth response: which credential this server accepted. */
  private _authKind: 'device' | 'legacy' | null = null;
  private _pairedDeviceId: string | null = null;
  private _daemonId: string | null = null;
  /** The daemon revoked this device: stop reconnecting until the token changes. */
  private revoked = false;
  private connectionState: ConnectionState = {
    status: 'disconnected',
    reconnectAttempts: 0,
  };

  private messageHandlers: Set<MessageHandler> = new Set();
  private stateChangeHandlers: Set<StateChangeHandler> = new Set();
  private reconnectHandlers: Set<ReconnectHandler> = new Set();
  private hasConnectedBefore = false;
  private pendingRequests: Map<string, { resolve: (r: WebSocketResponse) => void; reject: (e: Error) => void }> = new Map();

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private livenessTimer: ReturnType<typeof setInterval> | null = null;
  private quietTimer: ReturnType<typeof setTimeout> | null = null;
  private connectionTimer: ReturnType<typeof setTimeout> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private requestCounter = 0;
  private lastSessionId: string | undefined;

  // Liveness / zombie-socket tracking.
  /** Last message of any kind on the live socket (Date.now()). */
  private lastInboundAt = 0;
  /** Last ping sent on the live socket (Date.now()), 0 = none yet. */
  private lastPingSentAt = 0;
  /** When the oldest still-unanswered ping went out, 0 = none outstanding. */
  private pingOutstandingSince = 0;
  /**
   * Why the last live socket went away, reported once to the daemon
   * (client_reconnect_reason) after the next successful re-auth.
   */
  private pendingReason: (ClientReconnectReason & { at: number }) | null = null;
  // Latch so a single drop only runs handleDisconnect() once (the connect-timeout
  // path closes the socket AND calls handleDisconnect, and the later onclose would
  // otherwise fire it a second time, double-incrementing reconnectAttempts).
  private isDisconnecting = false;
  /** When the current connect attempt started (Date.now()), 0 when none. */
  private attemptStartedAt = 0;

  // Outbound send queue for fire-and-forget user payloads composed while the
  // socket is briefly down (reconnect window). Flushed on re-auth.
  private outboundQueue: unknown[] = [];
  private static readonly MAX_OUTBOUND_QUEUE = 100;

  constructor(server: Server) {
    this.server = server;
    this.serverId = server.id;
  }

  connect(): void {
    if (this.server.enabled === false || this.revoked) {
      return;
    }

    // Only guard against a genuinely live or in-flight socket. We key off the
    // actual WebSocket readyState rather than connectionState.status so that an
    // explicit connect() can always break out of a pending backoff: while we sit
    // in 'reconnecting' between retries there is no socket (handleDisconnect
    // nulled it), so this guard correctly lets us reconnect immediately instead
    // of waiting out the exponential delay.
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      return;
    }

    // An explicit connect() means "retry now" — cancel any scheduled backoff so
    // a stale timer can't fire a second doConnect() on top of this one.
    this.clearReconnectTimer();
    this.doConnect();
  }

  private doConnect(): void {
    this.clearTimers();
    // New connection attempt: re-arm the once-per-drop latch.
    this.isDisconnecting = false;
    if (this.pendingReason) this.pendingReason.attempts = (this.pendingReason.attempts ?? 0) + 1;

    this.updateState({
      status: this.connectionState.reconnectAttempts > 0 ? 'reconnecting' : 'connecting',
    });

    const protocol = this.server.useTls ? 'wss' : 'ws';
    const url = `${protocol}://${this.server.host}:${this.server.port}`;

    // Never leave an older socket alive behind the new one.
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      ServerConnection.detachSocket(old);
    }
    this.attemptStartedAt = Date.now();

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      this.connectionTimer = setTimeout(() => {
        if (ws !== this.ws) return;
        if (this.connectionState.status === 'connecting' || this.connectionState.status === 'reconnecting') {
          this.handleDisconnect('Connection timeout');
        }
      }, CONNECTION_TIMEOUT);

      // Every handler is bound to THIS socket: events from a socket that is no
      // longer this.ws (a late onclose / onmessage after it was replaced) are
      // ignored, so they can never tear down or feed the live connection.
      ws.onopen = () => { if (ws === this.ws) this.handleOpen(ws); };
      ws.onmessage = (event) => { if (ws === this.ws) this.handleMessage(event); };
      ws.onclose = (event) => { if (ws === this.ws) this.handleClose(event); };
      ws.onerror = () => {};
    } catch {
      this.handleDisconnect('Failed to create connection');
    }
  }

  /** Detach every handler from a socket we are done with and close it. */
  private static detachSocket(ws: WebSocket): void {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try {
      if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) ws.close();
    } catch {
      // ignore
    }
  }

  private handleOpen(ws: WebSocket): void {
    this.clearConnectionTimer();

    setTimeout(() => {
      if (ws === this.ws && ws.readyState === WebSocket.OPEN) {
        this.authenticate(this.server.token, ws);
      }
    }, 50);
  }

  private async authenticate(token: string, ws: WebSocket): Promise<void> {
    try {
      const requestId = `req_${++this.requestCounter}`;
      const response = await new Promise<WebSocketResponse>((resolve, reject) => {
        const timeout = setTimeout(() => {
          this.pendingRequests.delete(requestId);
          reject(new Error('Auth timeout'));
        }, 10000);
        this.pendingRequests.set(requestId, {
          resolve: (r) => { clearTimeout(timeout); resolve(r); },
          reject: (e) => { clearTimeout(timeout); reject(e); },
        });
        this.send({ type: 'authenticate', token, requestId, payload: { clientInfo: clientInfo() } }).catch(reject);
      });
      // The socket was replaced while we waited: this handshake is moot.
      if (ws !== this.ws) return;

      if (response.success) {
        this._isLocal = !!(response as unknown as { isLocal?: boolean }).isLocal;
        this._gitEnabled = (response as unknown as { gitEnabled?: boolean }).gitEnabled !== false;
        const auth = response as unknown as { authKind?: string; deviceId?: string; daemonId?: string };
        this._authKind = auth.authKind === 'device' ? 'device' : auth.authKind === 'legacy' ? 'legacy' : null;
        this._pairedDeviceId = typeof auth.deviceId === 'string' ? auth.deviceId : null;
        this._daemonId = typeof auth.daemonId === 'string' ? auth.daemonId : null;

        // Subscribe to broadcasts so we receive real-time status_change events
        const subscribePayload = this.lastSessionId ? { sessionId: this.lastSessionId } : undefined;
        const subResponse = await this.sendRequest('subscribe', subscribePayload, 10000);
        if (ws !== this.ws) return;
        if (subResponse.type === 'subscribed' && (subResponse as unknown as { sessionId?: string }).sessionId) {
          this.lastSessionId = (subResponse as unknown as { sessionId?: string }).sessionId;
        }

        this.clearQuiet();
        this.updateState({
          status: 'connected',
          error: undefined,
          quietUntil: undefined,
          lastConnected: Date.now(),
          // NOTE: reconnectAttempts is intentionally NOT reset here — that only
          // happens after STABLE_UPTIME of continuous connection (armStableTimer),
          // so a flapping link keeps widening its backoff.
        });
        this.startLiveness();
        this.armStableTimer();
        // Deliver anything the user composed while the socket was down.
        this.flushOutboundQueue();
        this.sendReconnectReason();

        // Fire reconnect event only on subsequent connections (not the first).
        // Subscribers (e.g. useConversation) use this to refetch state that may
        // have drifted while the socket was down.
        if (this.hasConnectedBefore) {
          this.reconnectHandlers.forEach((handler) => {
            try {
              handler();
            } catch (error) {
              console.error('Reconnect handler error:', error);
            }
          });
        }
        this.hasConnectedBefore = true;
      } else {
        if (response.error === 'device_revoked') this.revoked = true;
        this.updateState({
          status: 'error',
          error: this.revoked
            ? 'This device was signed out of the server. Pair it again.'
            : 'Authentication failed: ' + (response.error || 'Invalid token'),
        });
        this.ws?.close();
      }
    } catch {
      // Only the live socket's handshake may tear the connection down; a stale
      // one (already replaced) just goes away.
      if (ws === this.ws) this.handleDisconnect('Authentication failed');
    }
  }

  private handleMessage(event: MessageEvent): void {
    try {
      // Anything at all from the daemon proves the socket is alive.
      this.lastInboundAt = Date.now();
      const message: WebSocketResponse = JSON.parse(event.data as string);

      if (message.type === 'pong') return;

      if (
        message.type === 'token_invalidated' &&
        (message.payload as { reason?: string } | undefined)?.reason === 'device_revoked'
      ) {
        this.revoked = true;
      }

      if (message.requestId && this.pendingRequests.has(message.requestId)) {
        const { resolve } = this.pendingRequests.get(message.requestId)!;
        this.pendingRequests.delete(message.requestId);
        resolve(message);
        return;
      }

      this.messageHandlers.forEach((handler) => {
        try {
          handler(message);
        } catch (error) {
          console.error('Message handler error:', error);
        }
      });
    } catch (error) {
      console.error('Failed to parse message:', error);
    }
  }

  private handleClose(event: CloseEvent): void {
    this.noteDrop({
      trigger: 'onclose',
      closeCode: typeof event.code === 'number' ? event.code : undefined,
      wasClean: typeof event.wasClean === 'boolean' ? event.wasClean : undefined,
      detail: event.reason || undefined,
    });
    this.clearTimers();
    this.handleDisconnect(event.reason || 'Connection closed');
  }

  /** ms since anything arrived on the live socket. */
  private silentMs(): number {
    return this.lastInboundAt > 0 ? Date.now() - this.lastInboundAt : 0;
  }

  /**
   * Remember why a LIVE (connected) socket went away, for the daemon log.
   * Failed connect attempts after that keep the first reason (and count up).
   */
  private noteDrop(r: ClientReconnectReason): void {
    if (this.connectionState.status !== 'connected' || this.pendingReason) return;
    const reason: ClientReconnectReason & { at: number } = { ...r, at: Date.now() };
    if (reason.silentMs === undefined) reason.silentMs = this.silentMs();
    for (const k of Object.keys(reason) as Array<keyof typeof reason>) {
      if (reason[k] === undefined) delete reason[k];
    }
    this.pendingReason = reason;
  }

  private sendReconnectReason(): void {
    const r = this.pendingReason;
    this.pendingReason = null;
    if (!r || !this.hasConnectedBefore) return;
    const { at, ...rest } = r;
    const payload: ClientReconnectReason = { ...rest, downMs: Date.now() - at };
    // A request (not fire-and-forget) so an older daemon's "Unknown message
    // type" answer resolves it instead of reaching the broadcast handlers.
    this.sendRequest('client_reconnect_reason', payload, 5000).catch(() => {});
  }

  /** Open the quiet window (see QUIET_RECONNECT_MS); only for a connection that was live before. */
  private armQuiet(): void {
    if (!this.hasConnectedBefore) return;
    this.clearQuiet();
    // Set without notifying: the caller's next updateState carries it, so the
    // UI never sees a "reconnecting" render without it.
    this.connectionState = { ...this.connectionState, quietUntil: Date.now() + QUIET_RECONNECT_MS };
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null;
      if (this.connectionState.quietUntil !== undefined) this.updateState({ quietUntil: undefined });
    }, QUIET_RECONNECT_MS);
  }

  private clearQuiet(): void {
    if (this.quietTimer) {
      clearTimeout(this.quietTimer);
      this.quietTimer = null;
    }
  }

  private handleDisconnect(reason: string): void {
    // Only run once per drop. The connect-timeout path calls close() + this, and
    // the resulting onclose would otherwise re-enter and double-count attempts.
    if (this.isDisconnecting) return;
    this.isDisconnecting = true;
    // A live connection just went away: give the retry a moment before the UI
    // says so. (A failing retry is not live, so the window is not re-opened.)
    if (this.connectionState.status === 'connected') this.armQuiet();

    // Close the old socket and detach its handlers: a socket that is merely
    // forgotten keeps dispatching messages (browsers auto-pong the daemon's
    // pings, so the daemon never drops it) and its late onclose would hit
    // whatever socket is current by then.
    const old = this.ws;
    this.ws = null;
    if (old) ServerConnection.detachSocket(old);
    this.attemptStartedAt = 0;
    this.clearTimers();

    this.pendingRequests.forEach(({ reject }) => {
      reject(new Error('Connection lost'));
    });
    this.pendingRequests.clear();

    if (this.revoked) {
      this.updateState({
        status: 'error',
        error: 'This device was signed out of the server. Pair it again.',
      });
    } else if (this.server.enabled !== false && this.connectionState.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
      const attempts = this.connectionState.reconnectAttempts + 1;
      const baseDelay = Math.min(
        INITIAL_RECONNECT_DELAY * Math.pow(2, attempts - 1),
        MAX_RECONNECT_DELAY,
      );
      const jitter = Math.random() * 1000;
      const delay = baseDelay + jitter;

      this.updateState({
        status: 'reconnecting',
        error: reason,
        reconnectAttempts: attempts,
      });

      this.reconnectTimer = setTimeout(() => this.doConnect(), delay);
    } else {
      this.updateState({
        status: 'error',
        error: reason || 'Connection failed',
      });
    }
  }

  disconnect(): void {
    this.clearTimers();
    this.clearQuiet();
    this.pendingReason = null;

    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      ServerConnection.detachSocket(old);
    }
    this.attemptStartedAt = 0;

    this.pendingRequests.forEach(({ reject }) => {
      reject(new Error('Disconnected'));
    });
    this.pendingRequests.clear();

    this.updateState({
      status: 'disconnected',
      error: undefined,
      quietUntil: undefined,
      reconnectAttempts: 0,
    });
  }

  private clearTimers(): void {
    this.clearConnectionTimer();
    this.clearReconnectTimer();
    this.clearLiveness();
    this.clearStableTimer();
  }

  private clearStableTimer(): void {
    if (this.stableTimer) {
      clearTimeout(this.stableTimer);
      this.stableTimer = null;
    }
  }

  private armStableTimer(): void {
    this.clearStableTimer();
    this.stableTimer = setTimeout(() => {
      this.stableTimer = null;
      if (this.connectionState.reconnectAttempts !== 0) {
        this.updateState({ reconnectAttempts: 0 });
      }
    }, STABLE_UPTIME);
  }

  private clearConnectionTimer(): void {
    if (this.connectionTimer) {
      clearTimeout(this.connectionTimer);
      this.connectionTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearLiveness(): void {
    if (this.livenessTimer) {
      clearInterval(this.livenessTimer);
      this.livenessTimer = null;
    }
  }

  private startLiveness(): void {
    this.clearLiveness();
    // Fresh baseline so the new socket is not judged by the old one's silence.
    this.lastInboundAt = Date.now();
    this.lastPingSentAt = 0;
    this.pingOutstandingSince = 0;
    this.livenessTimer = setInterval(() => this.livenessTick(), LIVENESS_TICK);
  }

  private livenessTick(): void {
    if (!this.isConnected()) return;
    const now = Date.now();
    const silent = now - this.lastInboundAt;
    const unansweredFor = this.pingOutstandingSince > this.lastInboundAt ? now - this.pingOutstandingSince : 0;
    if (silent >= DEAD_SILENCE && unansweredFor >= PONG_TIMEOUT) {
      console.warn(
        `[${this.serverId}] Nothing heard for ${Math.round(silent / 1000)}s (ping unanswered ${Math.round(unansweredFor / 1000)}s) — connection dead, reconnecting`,
      );
      this.noteDrop({ trigger: 'pong-timeout', silentMs: silent });
      // A dead link may take minutes to report onclose: drop it now.
      this.handleDisconnect('Pong timeout');
      return;
    }
    if (now - this.lastPingSentAt >= PING_INTERVAL) this.sendPing();
  }

  private sendPing(): void {
    if (!this.isConnected()) return;
    // Only an unanswered ping restarts the clock: a probe while one is already
    // outstanding must not postpone the dead-socket verdict.
    const now = Date.now();
    if (!(this.pingOutstandingSince > this.lastInboundAt)) this.pingOutstandingSince = now;
    this.lastPingSentAt = now;
    this.send({ type: 'ping' }).catch(() => {});
  }

  private updateState(updates: Partial<ConnectionState>): void {
    this.connectionState = { ...this.connectionState, ...updates };
    this.stateChangeHandlers.forEach((handler) => {
      try {
        handler(this.connectionState);
      } catch (error) {
        console.error('State change handler error:', error);
      }
    });
  }

  async sendRequest(type: string, payload?: unknown, timeoutMs: number = 10000): Promise<WebSocketResponse> {
    const requestId = `req_${++this.requestCounter}`;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        reject(new Error('Request timeout'));
      }, timeoutMs);

      this.pendingRequests.set(requestId, {
        resolve: (response) => {
          clearTimeout(timeout);
          resolve(response);
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      });

      this.send({ type, payload, requestId }).catch((error) => {
        this.pendingRequests.delete(requestId);
        clearTimeout(timeout);
        reject(error);
      });
    });
  }

  async send(message: WebSocketMessage): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket is not connected');
    }
    this.ws.send(JSON.stringify(message));
  }

  /**
   * Fire-and-forget send for user-originated payloads (e.g. send_input) that must
   * survive a brief reconnect window. If the socket is OPEN the message goes out
   * immediately; otherwise it is queued (capped, oldest dropped) and flushed once
   * the connection re-authenticates. Unlike send()/sendRequest this never throws.
   *
   * Control messages (ping/authenticate/subscribe) must NOT use this path — they
   * go through send()/sendRequest so their disconnect semantics are preserved and
   * they are never queued or double-sent.
   */
  sendQueued(message: WebSocketMessage): void {
    // Only an AUTHENTICATED socket may carry it: the daemon drops anything sent
    // before auth ("Not authenticated"), so an open-but-authenticating socket queues.
    if (this.isConnected()) {
      try {
        this.ws!.send(JSON.stringify(message));
        return;
      } catch {
        // fall through to queue
      }
    }
    if (this.outboundQueue.length >= ServerConnection.MAX_OUTBOUND_QUEUE) {
      this.outboundQueue.shift();
      console.warn(`[${this.serverId}] Outbound queue full — dropping oldest queued message`);
    }
    this.outboundQueue.push(message);
  }

  private flushOutboundQueue(): void {
    if (this.outboundQueue.length === 0) return;
    const queued = this.outboundQueue;
    this.outboundQueue = [];
    for (const message of queued) {
      try {
        this.ws?.send(JSON.stringify(message));
      } catch (error) {
        console.error(`[${this.serverId}] Failed to flush queued message:`, error);
      }
    }
  }

  /**
   * Detect and recover a "zombie" socket after mobile suspend/resume: readyState
   * is OPEN and status is 'connected', but no traffic has flowed and the peer is
   * effectively gone. Safe to call frequently; no-op unless currently connected.
   */
  checkAlive(): void {
    if (this.connectionState.status !== 'connected') return;
    const silent = this.silentMs();
    if (silent > PING_INTERVAL + PONG_TIMEOUT) {
      console.warn(
        `[${this.serverId}] Socket stale on resume (${Math.round(silent / 1000)}s silent) — forcing reconnect`,
      );
      this.noteDrop({ trigger: 'resume-stale', silentMs: silent });
      this.handleDisconnect('stale on resume');
      return;
    }
    // Not stale yet — send an immediate ping so a dead-but-OPEN socket surfaces
    // fast rather than waiting for the next scheduled ping.
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendPing();
    }
  }

  isConnected(): boolean {
    return this.connectionState.status === 'connected' && this.ws?.readyState === WebSocket.OPEN;
  }

  getState(): ConnectionState {
    return this.connectionState;
  }

  getServer(): Server {
    return this.server;
  }

  get isLocal(): boolean {
    return this._isLocal;
  }

  get gitEnabled(): boolean {
    return this._gitEnabled;
  }

  /** 'device' (paired token), 'legacy' (server token), null before auth / older daemons. */
  get authKind(): 'device' | 'legacy' | null {
    return this._authKind;
  }

  get pairedDeviceId(): string | null {
    return this._pairedDeviceId;
  }

  get daemonId(): string | null {
    return this._daemonId;
  }

  get isRevoked(): boolean {
    return this.revoked;
  }

  updateServerConfig(server: Server): void {
    const wasConnected = this.isConnected();
    const configChanged =
      this.server.host !== server.host ||
      this.server.port !== server.port ||
      this.server.token !== server.token ||
      this.server.useTls !== server.useTls;

    if (this.server.token !== server.token) this.revoked = false;
    this.server = server;

    if (server.enabled === false) {
      this.disconnect();
      return;
    }

    if (configChanged && wasConnected) {
      this.disconnect();
      this.connect();
    }
  }

  async switchSession(sessionId: string): Promise<boolean> {
    this.lastSessionId = sessionId;
    if (this.isConnected()) {
      try {
        const response = await this.sendRequest('switch_session', { sessionId });
        return response.success;
      } catch {
        return false;
      }
    }
    return false;
  }

  clearSessionSubscription(): void {
    this.lastSessionId = undefined;
    if (this.isConnected()) {
      this.send({ type: 'switch_session', payload: { sessionId: null } }).catch(() => {});
    }
  }

  /**
   * Resume / focus / online nudge. Probes a connected socket; otherwise retries
   * now, but never interrupts a connect attempt that is still within its connect
   * timeout, never retries more than once per MIN_KICK_GAP, and keeps the
   * backoff counter (only STABLE_UPTIME of real uptime resets it).
   */
  kick(): void {
    if (this.server.enabled === false || this.revoked) return;
    if (this.connectionState.status === 'connected') {
      this.checkAlive();
      return;
    }
    const age = this.attemptStartedAt ? Date.now() - this.attemptStartedAt : Infinity;
    const inFlight = !!this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN);
    // In flight and young: its own timeouts (connect / auth / subscribe) decide.
    // An older one (timers frozen while the app was suspended) is restarted.
    if (inFlight && age < CONNECTION_TIMEOUT) return;
    if (age < MIN_KICK_GAP) return;
    this.clearReconnectTimer();
    this.doConnect();
  }

  /**
   * The app comes back after being hidden for `hiddenMs` (the caller decides
   * that was long enough to matter: Android cuts a backgrounded app's network
   * within seconds, so the socket is most likely dead even though it reads
   * OPEN). A live socket is replaced right away instead of being probed (which
   * could take up to DEAD_SILENCE to fail); a connect attempt that began before
   * the app was hidden is restarted. Quietly: the UI keeps showing the
   * connection as up for QUIET_RECONNECT_MS.
   */
  resumeAfterHidden(hiddenMs: number): void {
    if (this.server.enabled === false || this.revoked) return;
    if (this.connectionState.status === 'connected') {
      const silent = this.silentMs();
      console.info(
        `[${this.serverId}] Resumed after ${Math.round(hiddenMs / 1000)}s hidden (${Math.round(silent / 1000)}s silent) — fresh reconnect`,
      );
      this.noteDrop({ trigger: 'resume-stale', silentMs: silent, hiddenMs });
      this.armQuiet();
      const old = this.ws;
      this.ws = null;
      if (old) ServerConnection.detachSocket(old);
      this.attemptStartedAt = 0;
      this.clearTimers();
      this.pendingRequests.forEach(({ reject }) => reject(new Error('Connection lost')));
      this.pendingRequests.clear();
      this.doConnect();
      return;
    }
    const startedBeforeHide = this.attemptStartedAt > 0 && Date.now() - this.attemptStartedAt >= hiddenMs;
    const inFlight = !!this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN);
    if (inFlight && startedBeforeHide) {
      this.clearReconnectTimer();
      this.doConnect();
      return;
    }
    this.kick();
  }

  reconnect(): void {
    this.connectionState.reconnectAttempts = 0;
    this.disconnect();
    this.connect();
  }

  onMessage(handler: MessageHandler): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onStateChange(handler: StateChangeHandler): () => void {
    this.stateChangeHandlers.add(handler);
    handler(this.connectionState);
    return () => this.stateChangeHandlers.delete(handler);
  }

  /**
   * Subscribe to reconnect events. Fires once per successful re-auth + re-subscribe
   * AFTER the connection had previously been established and dropped. Does NOT fire
   * on the initial connect — only on subsequent reconnections. Use this to refetch
   * state that may have drifted while the socket was down.
   */
  onReconnect(handler: ReconnectHandler): () => void {
    this.reconnectHandlers.add(handler);
    return () => this.reconnectHandlers.delete(handler);
  }
}
