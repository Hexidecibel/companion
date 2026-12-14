import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ServerConnection, PING_INTERVAL, DEAD_SILENCE, QUIET_RECONNECT_MS } from '../ServerConnection';
import { shownStatus } from '../connectionDisplay';
import type { Server } from '../../types';

// A fake WebSocket that behaves like a browser one: close() moves to CLOSING and
// fires onclose LATER (as the close handshake would), so late events from an old
// socket can be observed.
class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { reason: string; code?: number; wasClean?: boolean }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: Array<{ type: string; requestId?: string; [k: string]: unknown }> = [];
  closeCalls = 0;

  constructor(public url: string) {
    FakeWebSocket.all.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.closeCalls++;
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSING;
    setTimeout(() => this.fireClose('closed by client'), 1500);
  }

  // helpers
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }
  message(data: object): void {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
  fireClose(reason = '', code = 1006, wasClean = false): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ reason, code, wasClean });
  }
  last(type: string) {
    return [...this.sent].reverse().find((m) => m.type === type);
  }
}

vi.stubGlobal('WebSocket', FakeWebSocket);

const server: Server = { id: 's', name: 'S', host: 'h', port: 1, token: 't', useTls: false };
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

/** Open the newest socket and run the auth + subscribe handshake to 'connected'. */
async function handshake(conn: ServerConnection): Promise<FakeWebSocket> {
  const ws = FakeWebSocket.all[FakeWebSocket.all.length - 1];
  ws.open();
  await vi.advanceTimersByTimeAsync(50);
  ws.message({ type: 'authenticated', success: true, requestId: ws.last('authenticate')!.requestId });
  await flush();
  ws.message({ type: 'subscribed', success: true, requestId: ws.last('subscribe')!.requestId });
  await flush();
  expect(conn.getState().status).toBe('connected');
  return ws;
}

/** Answer every ping sent so far on this socket (as the daemon would). */
function answerPings(ws: FakeWebSocket): void {
  for (const m of ws.sent) {
    if (m.type === 'ping' && !m.answered) {
      m.answered = true;
      ws.message({ type: 'pong', success: true });
    }
  }
}

describe('ServerConnection liveness and resume', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.all = [];
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('declares a silent socket dead within ~45 s, not before 40 s', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws = await handshake(conn);
    await vi.advanceTimersByTimeAsync(DEAD_SILENCE - 1000);
    expect(ws.closeCalls).toBe(0);
    expect(conn.getState().status).toBe('connected');
    await vi.advanceTimersByTimeAsync(6000);
    expect(ws.closeCalls).toBe(1);
    expect(conn.getState().status).toBe('reconnecting');
  });

  it('answered pings keep the socket alive indefinitely', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws = await handshake(conn);
    for (let i = 0; i < 40; i++) {
      await vi.advanceTimersByTimeAsync(5000);
      answerPings(ws);
    }
    expect(ws.closeCalls).toBe(0);
    expect(conn.getState().status).toBe('connected');
  });

  it('counts ANY inbound message as proof of life, not only pong', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws = await handshake(conn);
    for (let i = 0; i < 30; i++) {
      await vi.advanceTimersByTimeAsync(10_000);
      ws.message({ type: 'status_change', success: true, sessionId: 'a', payload: {} });
    }
    expect(ws.closeCalls).toBe(0);
    expect(conn.getState().status).toBe('connected');
  });

  it('throttled timers (hidden tab) never false-kill a socket whose pings are answered', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws = await handshake(conn);
    await vi.advanceTimersByTimeAsync(PING_INTERVAL);
    answerPings(ws);
    // The tab sleeps: the wall clock jumps 60 s without timers running.
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(conn.getState().status).toBe('connected');
    expect(ws.sent.filter((m) => m.type === 'ping').length).toBe(2);
  });

  it('pings every PING_INTERVAL', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws = await handshake(conn);
    await vi.advanceTimersByTimeAsync(PING_INTERVAL * 3);
    expect(ws.sent.filter((m) => m.type === 'ping').length).toBe(3);
  });

  it('resumeAfterHidden replaces a connected socket immediately, quietly', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws1 = await handshake(conn);
    const states: string[] = [];
    conn.onStateChange((s) => states.push(shownStatus(s)));
    states.length = 0;
    conn.resumeAfterHidden(30_000);
    expect(ws1.closeCalls).toBe(1);
    expect(FakeWebSocket.all).toHaveLength(2); // no backoff wait
    expect(shownStatus(conn.getState())).toBe('connected');
    await handshake(conn);
    expect(states.every((s) => s === 'connected')).toBe(true);
    const ws2 = FakeWebSocket.all[1];
    const reason = ws2.last('client_reconnect_reason');
    expect(reason?.payload).toMatchObject({ trigger: 'resume-stale', hiddenMs: 30_000, attempts: 1 });
  });

  it('resumeAfterHidden restarts a connect attempt that began before the app was hidden', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    await handshake(conn);
    FakeWebSocket.all[0].fireClose('gone');
    await vi.advanceTimersByTimeAsync(2100); // retry is in flight
    expect(FakeWebSocket.all).toHaveLength(2);
    vi.setSystemTime(Date.now() + 5000);
    conn.resumeAfterHidden(5000);
    expect(FakeWebSocket.all).toHaveLength(3);
    expect(FakeWebSocket.all[1].closeCalls).toBe(1);
  });

  it('a short blip (kick) only probes with a ping', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws = await handshake(conn);
    conn.kick();
    expect(ws.closeCalls).toBe(0);
    expect(ws.sent.filter((m) => m.type === 'ping').length).toBe(1);
  });

  it('hides the reconnecting state for the first QUIET_RECONNECT_MS after a drop', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    await handshake(conn);
    // Make the retry slow: the first retry socket never opens.
    FakeWebSocket.all[0].fireClose('gone');
    expect(conn.getState().status).toBe('reconnecting');
    expect(shownStatus(conn.getState())).toBe('connected');
    const seen: string[] = [];
    conn.onStateChange((s) => seen.push(shownStatus(s)));
    await vi.advanceTimersByTimeAsync(QUIET_RECONNECT_MS + 10);
    expect(shownStatus(conn.getState())).toBe('reconnecting');
    expect(seen[seen.length - 1]).toBe('reconnecting'); // subscribers were told
  });

  it('the initial connect is never hidden', () => {
    const conn = new ServerConnection(server);
    conn.connect();
    expect(shownStatus(conn.getState())).toBe('connecting');
  });

  it('sends client_reconnect_reason once after reconnecting from a close', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws1 = await handshake(conn);
    expect(ws1.last('client_reconnect_reason')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(3000);
    ws1.fireClose('', 1006, false);
    await vi.advanceTimersByTimeAsync(2100);
    const ws2 = await handshake(conn);
    const sent = ws2.sent.filter((m) => m.type === 'client_reconnect_reason');
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ trigger: 'onclose', closeCode: 1006, wasClean: false, attempts: 1 });
    const p = sent[0].payload as { silentMs: number; downMs: number };
    expect(p.silentMs).toBeGreaterThanOrEqual(3000);
    expect(p.downMs).toBeGreaterThan(0);
  });

  it('reports pong-timeout as the trigger after a dead-socket drop', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    await handshake(conn);
    await vi.advanceTimersByTimeAsync(DEAD_SILENCE + 5000);
    await vi.advanceTimersByTimeAsync(2100);
    const ws2 = await handshake(conn);
    expect(ws2.last('client_reconnect_reason')?.payload).toMatchObject({ trigger: 'pong-timeout' });
  });

  it('authenticate carries clientInfo and never more than the token it needs', async () => {
    const conn = new ServerConnection(server);
    conn.connect();
    const ws = FakeWebSocket.all[0];
    ws.open();
    await vi.advanceTimersByTimeAsync(50);
    const auth = ws.last('authenticate')!;
    expect(auth.token).toBe('t');
    const info = (auth.payload as { clientInfo?: Record<string, unknown> }).clientInfo;
    expect(info?.platform).toBe('browser');
    expect(typeof info?.deviceLabel).toBe('string');
  });
});
