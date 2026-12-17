/**
 * Apple Push Notification service, direct (no Firebase): token-based auth
 * (ES256 provider JWT from a .p8 key) over HTTP/2, node built-ins only.
 *
 * Config comes from the environment (never config.json):
 *   APNS_KEY_P8   the .p8 key: base64 of the PEM (env files cannot hold the
 *                 multi-line PEM) or the PEM itself
 *   APNS_KEY_ID   the key's 10-char id
 *   APNS_TEAM_ID  the Apple developer team id (default 8NXF7SYHC3, the
 *                 team that signs the Companion app; not secret)
 *   APNS_TOPIC    the app bundle id (default com.hexidecibel.companion)
 * Values are never logged; only key NAMES are.
 *
 * Per token the result is one of: sent, drop (token is dead: remove the
 * device), retryable / failed (keep the device; the escalation backstop
 * covers it), fatal-config (key / team / topic problem: keep the device, log
 * loudly). A BadDeviceToken is first retried on the other environment
 * (production <-> sandbox), since the app can guess its environment wrong.
 */
import * as crypto from 'crypto';
import * as http2 from 'http2';
import { isSandbox } from './sandbox';

export type ApnsEnv = 'production' | 'sandbox';

export const APNS_HOSTS: Record<ApnsEnv, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};

export const APNS_DEFAULT_TOPIC = 'com.hexidecibel.companion';
/** Team id of the shipped app (public: it is in every signed build). */
export const APNS_DEFAULT_TEAM_ID = '8NXF7SYHC3';
export const APNS_MAX_PAYLOAD_BYTES = 4096;
/** Apple rejects provider tokens older than 60 min; refresh well before. */
const JWT_MAX_AGE_MS = 50 * 60_000;
/** Refreshing more often than every 20 min gets TooManyProviderTokenUpdates. */
const JWT_MIN_REFRESH_MS = 20 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const SESSION_IDLE_MS = 10 * 60_000;
const EXPIRATION_S = 3600;
const TOKEN_LOG_PREVIEW = 8;

export interface ApnsConfig {
  key: crypto.KeyObject;
  keyId: string;
  teamId: string;
  topic: string;
}

export interface ApnsNotification {
  title: string;
  body: string;
  type?: string;
  sessionId?: string;
  sessionName?: string;
}

type AttemptOutcome = 'sent' | 'drop' | 'wrong-env' | 'retryable' | 'failed' | 'fatal-config';
export type ApnsOutcome = Exclude<AttemptOutcome, 'wrong-env'>;

export interface ApnsDeliveryResult {
  outcome: ApnsOutcome;
  /** The environment the final attempt went to. */
  env: ApnsEnv;
  /** True when a BadDeviceToken fallback found the token in the other environment. */
  envChanged: boolean;
  status?: number;
  reason?: string;
}

/** What PushNotificationService needs (tests inject a fake). */
export interface ApnsDeliverer {
  deliver(token: string, env: ApnsEnv, note: ApnsNotification): Promise<ApnsDeliveryResult>;
  close(): void;
}

/**
 * Read the APNs config from env. Returns null (and logs which key NAMES are
 * missing or bad) when it cannot be used.
 */
export function apnsConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  log: (line: string) => void = (l) => console.log(l)
): ApnsConfig | null {
  const raw = (env.APNS_KEY_P8 || '').trim();
  const keyId = (env.APNS_KEY_ID || '').trim();
  const teamId = (env.APNS_TEAM_ID || '').trim() || APNS_DEFAULT_TEAM_ID;
  const topic = (env.APNS_TOPIC || '').trim() || APNS_DEFAULT_TOPIC;
  const missing = [!raw && 'APNS_KEY_P8', !keyId && 'APNS_KEY_ID'].filter(Boolean);
  if (missing.length > 0) {
    log(`APNs: not configured (missing ${missing.join(', ')})`);
    return null;
  }
  const pem = raw.startsWith('-----BEGIN') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  let key: crypto.KeyObject;
  try {
    key = crypto.createPrivateKey(pem);
  } catch {
    log('APNs: not configured (APNS_KEY_P8 is not a valid private key)');
    return null;
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    log('APNs: not configured (APNS_KEY_P8 is not an EC P-256 key)');
    return null;
  }
  return { key, keyId, teamId, topic };
}

function truncate(s: string, len: number): string {
  if (s.length <= len) return s;
  return len <= 3 ? s.slice(0, len) : s.slice(0, len - 3) + '...';
}

/** The JSON body, trimmed so it never exceeds Apple's 4 KB limit. */
export function buildApnsBody(note: ApnsNotification, timestampMs: number): string {
  const f = { title: note.title, body: note.body, sessionName: note.sessionName ?? '' };
  const make = () => {
    const payload: Record<string, unknown> = {
      aps: {
        alert: { title: f.title, body: f.body },
        sound: 'default',
        ...(note.sessionId ? { 'thread-id': note.sessionId } : {}),
      },
      type: note.type ?? 'waiting_for_input',
      timestamp: timestampMs,
    };
    if (note.sessionId) payload.sessionId = note.sessionId;
    if (f.sessionName) payload.sessionName = f.sessionName;
    return JSON.stringify(payload);
  };
  for (let i = 0; i < 64; i++) {
    const json = make();
    if (Buffer.byteLength(json) <= APNS_MAX_PAYLOAD_BYTES) return json;
    const longest = (['body', 'sessionName', 'title'] as const).reduce((a, b) =>
      f[b].length > f[a].length ? b : a
    );
    f[longest] = truncate(f[longest], Math.floor(f[longest].length * 0.75));
  }
  return make();
}

const b64url = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

const FATAL_REASONS = new Set([
  'DeviceTokenNotForTopic',
  'TopicDisallowed',
  'BadTopic',
  'MissingTopic',
  'BadCertificate',
  'BadCertificateEnvironment',
  'InvalidProviderToken',
  'MissingProviderToken',
  'Forbidden',
  // The key is restricted to the other environment (Apple's per-environment keys).
  'BadEnvironmentKeyInToken',
]);

type ConnectFn = (authority: string) => http2.ClientHttp2Session;

interface CachedSession {
  session: http2.ClientHttp2Session;
  inflight: number;
  idle?: NodeJS.Timeout;
}

export class ApnsSender implements ApnsDeliverer {
  private readonly connect: ConnectFn;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly timeoutMs: number;
  private readonly sessions = new Map<ApnsEnv, CachedSession>();
  private jwt: { token: string; issuedAt: number } | null = null;

  constructor(
    private readonly config: ApnsConfig,
    opts: {
      connect?: ConnectFn;
      now?: () => number;
      log?: (line: string) => void;
      timeoutMs?: number;
      /** For the sandbox guard (defaults to process.env). */
      env?: NodeJS.ProcessEnv;
    } = {}
  ) {
    if (isSandbox(opts.env ?? process.env)) {
      throw new Error('APNs: refusing to send from a sandbox daemon (COMPANION_SANDBOX=1)');
    }
    this.connect = opts.connect ?? ((authority) => http2.connect(authority));
    this.now = opts.now ?? (() => Date.now());
    this.log = opts.log ?? ((l) => console.log(l));
    this.timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  /** Send one notification, with the BadDeviceToken environment fallback. */
  async deliver(token: string, env: ApnsEnv, note: ApnsNotification): Promise<ApnsDeliveryResult> {
    const first = await this.attempt(token, env, note);
    if (first.outcome !== 'wrong-env')
      return { ...first, outcome: first.outcome, env, envChanged: false };
    const other: ApnsEnv = env === 'production' ? 'sandbox' : 'production';
    const second = await this.attempt(token, other, note);
    if (second.outcome === 'sent')
      return { ...second, outcome: 'sent', env: other, envChanged: true };
    // BadDeviceToken in both environments: the token is garbage.
    const outcome: ApnsOutcome = second.outcome === 'wrong-env' ? 'drop' : second.outcome;
    return { ...second, outcome, env: other, envChanged: false };
  }

  /** One attempt on one host, no environment fallback (scripts/apns-send.js --check). */
  async sendOnce(
    token: string,
    env: ApnsEnv,
    note: ApnsNotification
  ): Promise<{ outcome: ApnsOutcome | 'wrong-env'; status?: number; reason?: string }> {
    return this.attempt(token, env, note);
  }

  /** Close every HTTP/2 session (shutdown / script exit). */
  close(): void {
    for (const env of [...this.sessions.keys()]) this.dropSession(env, true);
  }

  private providerToken(force = false): string {
    const now = this.now();
    if (!force && this.jwt && now - this.jwt.issuedAt < JWT_MAX_AGE_MS) return this.jwt.token;
    const data = `${b64url({ alg: 'ES256', kid: this.config.keyId })}.${b64url({
      iss: this.config.teamId,
      iat: Math.floor(now / 1000),
    })}`;
    // ieee-p1363 (raw r||s): the default DER signature is an invalid JWS.
    const sig = crypto.sign('sha256', Buffer.from(data), {
      key: this.config.key,
      dsaEncoding: 'ieee-p1363',
    });
    this.jwt = { token: `${data}.${sig.toString('base64url')}`, issuedAt: now };
    return this.jwt.token;
  }

  private async attempt(
    token: string,
    env: ApnsEnv,
    note: ApnsNotification
  ): Promise<{ outcome: AttemptOutcome; status?: number; reason?: string }> {
    let res = await this.request(token, env, note, this.providerToken());
    if (
      res.status === 403 &&
      (res.reason === 'ExpiredProviderToken' || res.reason === 'InvalidProviderToken') &&
      this.jwt &&
      this.now() - this.jwt.issuedAt >= JWT_MIN_REFRESH_MS
    ) {
      res = await this.request(token, env, note, this.providerToken(true));
    }
    const outcome = this.classify(res.status, res.reason);
    const preview = token.slice(0, TOKEN_LOG_PREVIEW);
    if (res.reason === 'BadEnvironmentKeyInToken') {
      this.log(
        `APNs: CONFIG ERROR the key (${this.config.keyId}) is not enabled for ${env} ` +
          `(token ${preview}...): ${env === 'sandbox' ? 'development builds' : 'TestFlight / App Store builds'} ` +
          'cannot be reached with it; device kept'
      );
    } else if (outcome === 'fatal-config') {
      this.log(
        `APNs: CONFIG ERROR ${res.status} ${res.reason ?? ''} (token ${preview}...): check APNS_KEY_ID, ` +
          `APNS_TEAM_ID and that the topic (${this.config.topic}) is the app bundle id; device kept`
      );
    } else if (outcome !== 'sent') {
      this.log(
        `APNs: ${env} ${res.status || 'no response'} ${res.reason ?? ''} for token ${preview}... -> ${outcome}`
      );
    }
    return { outcome, status: res.status, reason: res.reason };
  }

  private classify(status: number, reason?: string): AttemptOutcome {
    if (status === 200) return 'sent';
    if (status === 410) return 'drop';
    if (status === 400 && reason === 'BadDeviceToken') return 'wrong-env';
    if (reason === 'ExpiredProviderToken') return 'retryable';
    if (reason && FATAL_REASONS.has(reason)) return 'fatal-config';
    if (status === 0 || status === 429 || status >= 500) return 'retryable';
    return 'failed';
  }

  private getSession(env: ApnsEnv): CachedSession {
    const cached = this.sessions.get(env);
    if (cached && !cached.session.destroyed && !cached.session.closed) return cached;
    if (cached) this.dropSession(env, false);
    const session = this.connect(APNS_HOSTS[env]);
    const entry: CachedSession = { session, inflight: 0 };
    const forget = () => {
      if (this.sessions.get(env) === entry) this.dropSession(env, false);
    };
    session.on('goaway', forget);
    session.on('error', forget);
    session.on('close', forget);
    session.unref();
    this.sessions.set(env, entry);
    return entry;
  }

  private dropSession(env: ApnsEnv, close: boolean): void {
    const entry = this.sessions.get(env);
    if (!entry) return;
    this.sessions.delete(env);
    if (entry.idle) clearTimeout(entry.idle);
    if (close || !entry.session.destroyed) {
      try {
        entry.session.close();
      } catch {
        // already gone
      }
    }
  }

  private request(
    token: string,
    env: ApnsEnv,
    note: ApnsNotification,
    jwt: string
  ): Promise<{ status: number; reason?: string }> {
    const nowMs = this.now();
    const headers: http2.OutgoingHttpHeaders = {
      ':method': 'POST',
      ':path': `/3/device/${token}`,
      authorization: `bearer ${jwt}`,
      'apns-topic': this.config.topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(nowMs / 1000) + EXPIRATION_S),
    };
    if (note.sessionId && Buffer.byteLength(note.sessionId) <= 64) {
      headers['apns-collapse-id'] = note.sessionId;
    }
    const body = buildApnsBody(note, nowMs);

    return new Promise((resolve) => {
      let entry: CachedSession;
      let stream: http2.ClientHttp2Stream;
      try {
        entry = this.getSession(env);
        stream = entry.session.request(headers);
      } catch {
        this.dropSession(env, false);
        resolve({ status: 0, reason: 'connect-failed' });
        return;
      }
      // Keep the process alive only while a request is in flight.
      if (entry.inflight++ === 0) entry.session.ref();
      if (entry.idle) clearTimeout(entry.idle);

      let status = 0;
      let data = '';
      let done = false;
      const finish = (r: { status: number; reason?: string }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (--entry.inflight === 0) {
          entry.session.unref();
          if (this.sessions.get(env) === entry) {
            entry.idle = setTimeout(() => {
              if (this.sessions.get(env) === entry) this.dropSession(env, true);
            }, SESSION_IDLE_MS);
            entry.idle.unref?.();
          }
        }
        resolve(r);
      };
      const timer = setTimeout(() => {
        try {
          stream.close(http2.constants.NGHTTP2_CANCEL);
        } catch {
          // ignore
        }
        finish({ status: 0, reason: 'timeout' });
      }, this.timeoutMs);
      timer.unref?.();

      stream.setEncoding('utf8');
      stream.on('response', (h) => {
        status = Number(h[':status']) || 0;
      });
      stream.on('data', (chunk: string) => {
        data += chunk;
      });
      stream.on('end', () => {
        let reason: string | undefined;
        if (data) {
          try {
            reason = (JSON.parse(data) as { reason?: string }).reason;
          } catch {
            reason = undefined;
          }
        }
        finish({ status, reason });
      });
      stream.on('error', () => finish({ status: 0, reason: 'stream-error' }));
      stream.end(body);
    });
  }
}
