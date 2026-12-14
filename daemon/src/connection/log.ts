/**
 * Self-explaining connection logs: who a socket is (on authenticate), why it
 * went away (on disconnect, and the client's own account after it
 * reconnects). Pure helpers; websocket.ts does the I/O. Never logs tokens:
 * only the fields named here are read from client-supplied payloads.
 */
import type { ClientInfo, ClientReconnectReason, ReconnectTrigger } from './protocol';

const FIELD_MAX = 80;
const UA_MAX = 160;
const TRIGGERS: ReadonlySet<ReconnectTrigger> = new Set([
  'onclose',
  'pong-timeout',
  'resume-stale',
  'other',
]);

// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\x00-\x1f\x7f"]/g;

/** Printable ASCII only, no quotes, trimmed and capped (client-supplied text goes into the journal). */
function clean(raw: unknown, max = FIELD_MAX): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.replace(UNSAFE_CHARS, '').trim().slice(0, max);
  return s || undefined;
}

function nonNegInt(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return undefined;
  return Math.round(raw);
}

export function sanitizeClientInfo(raw: unknown): ClientInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const info: ClientInfo = {};
  const platform = clean(r.platform);
  const appVersion = clean(r.appVersion);
  const deviceLabel = clean(r.deviceLabel);
  if (platform) info.platform = platform;
  if (appVersion) info.appVersion = appVersion;
  if (deviceLabel) info.deviceLabel = deviceLabel;
  return Object.keys(info).length ? info : undefined;
}

export function sanitizeReconnectReason(raw: unknown): ClientReconnectReason | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const trigger = TRIGGERS.has(r.trigger as ReconnectTrigger)
    ? (r.trigger as ReconnectTrigger)
    : 'other';
  const out: ClientReconnectReason = { trigger };
  const closeCode = nonNegInt(r.closeCode);
  if (closeCode !== undefined) out.closeCode = closeCode;
  if (typeof r.wasClean === 'boolean') out.wasClean = r.wasClean;
  for (const k of ['silentMs', 'hiddenMs', 'downMs', 'attempts'] as const) {
    const v = nonNegInt(r[k]);
    if (v !== undefined) out[k] = v;
  }
  const detail = clean(r.detail);
  if (detail) out.detail = detail;
  return out;
}

/** The client fields these lines read (a structural slice of AuthenticatedClient). */
export interface ConnLogClient {
  id: string;
  clientInfo?: ClientInfo;
  remoteAddress?: string;
  forwardedFor?: string;
  userAgent?: string;
  authKind?: string;
  connectedAt?: number;
  lastMessageAt?: number;
  lastPongTime?: number;
  presence?: { visible: boolean; at: number };
}

const dash = (v: string | undefined) => v || '-';
const quoted = (v: string | undefined) => (v ? `"${v}"` : '-');
const secs = (ms: number) => `${Math.max(0, Math.round(ms / 1000))}s`;
const ago = (at: number | undefined, now: number) => (at ? secs(now - at) : '-');

export function formatClientInfoLine(c: ConnLogClient): string {
  const i = c.clientInfo || {};
  return (
    `WebSocket: Client info (${c.id}) platform=${dash(i.platform)} app=${dash(i.appVersion)} ` +
    `device=${quoted(i.deviceLabel)} auth=${dash(c.authKind)} peer=${dash(c.remoteAddress)} ` +
    `xff=${dash(clean(c.forwardedFor))} ua=${quoted(clean(c.userAgent, UA_MAX))}`
  );
}

export function formatDisconnectLine(
  c: ConnLogClient,
  code: number,
  reason: string,
  now: number
): string {
  const presence = c.presence
    ? `${c.presence.visible ? 'visible' : 'hidden'}@${secs(now - c.presence.at)}`
    : '-';
  return (
    `WebSocket: Client disconnected (${c.id}) code=${code} reason=${clean(reason) || 'none'} ` +
    `dur=${ago(c.connectedAt, now)} lastMsg=${ago(c.lastMessageAt, now)} lastPong=${ago(c.lastPongTime, now)} ` +
    `presence=${presence} platform=${dash(c.clientInfo?.platform)}`
  );
}

function fmtSecs(ms: number): string {
  const s = ms / 1000;
  return s < 10 && !Number.isInteger(s) ? `${s.toFixed(1)}s` : `${Math.round(s)}s`;
}

export function formatReconnectReasonLine(
  id: string,
  r: ClientReconnectReason,
  info?: ClientInfo
): string {
  const parts = [`trigger=${r.trigger}`];
  if (r.closeCode !== undefined) parts.push(`code=${r.closeCode}`);
  if (r.wasClean !== undefined) parts.push(`clean=${r.wasClean}`);
  if (r.silentMs !== undefined) parts.push(`silent=${fmtSecs(r.silentMs)}`);
  if (r.hiddenMs !== undefined) parts.push(`hidden=${fmtSecs(r.hiddenMs)}`);
  if (r.downMs !== undefined) parts.push(`down=${fmtSecs(r.downMs)}`);
  if (r.attempts !== undefined) parts.push(`attempts=${r.attempts}`);
  if (r.detail) parts.push(`detail="${r.detail}"`);
  parts.push(`platform=${dash(info?.platform)}`);
  return `WebSocket: Client reconnect reason (${id}) ${parts.join(' ')}`;
}

/**
 * Dead-socket reaper rule: nothing heard from the client (native pong, app
 * ping or ANY other message) for longer than timeoutMs.
 */
export function isClientDead(
  c: { lastPongTime: number; lastMessageAt?: number },
  now: number,
  timeoutMs: number
): boolean {
  const heard = Math.max(c.lastPongTime || 0, c.lastMessageAt || 0);
  return now - heard > timeoutMs;
}
