/**
 * APNs direct sender: config from env, ES256 provider JWT, HTTP/2 request
 * shape, status mapping, environment fallback and session lifecycle. All
 * traffic goes through an injected fake `connect`; nothing reaches Apple.
 */
import * as crypto from 'crypto';
import { EventEmitter } from 'events';
import {
  ApnsSender,
  apnsConfigFromEnv,
  buildApnsBody,
  APNS_HOSTS,
  APNS_MAX_PAYLOAD_BYTES,
  type ApnsConfig,
} from '../src/apns';

function makePem(): string {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

function makeConfig(pem = makePem()): ApnsConfig {
  const cfg = apnsConfigFromEnv(
    { APNS_KEY_P8: pem, APNS_KEY_ID: 'KEYID12345', APNS_TEAM_ID: 'TEAM123456' },
    () => {}
  );
  if (!cfg) throw new Error('config');
  return cfg;
}

const TOKEN = 'a'.repeat(64);

interface Reply {
  status: number;
  reason?: string;
  /** Never answer (timeout test). */
  hang?: boolean;
}

class FakeStream extends EventEmitter {
  body = '';
  closed = false;
  setEncoding() {}
  end(b?: string) {
    if (b) this.body += b;
  }
  close() {
    this.closed = true;
  }
}

class FakeSession extends EventEmitter {
  requests: { headers: Record<string, string | number>; stream: FakeStream }[] = [];
  unrefCalls = 0;
  refCalls = 0;
  closedCalled = false;
  destroyed = false;
  constructor(
    public url: string,
    private replies: Reply[]
  ) {
    super();
  }
  unref() {
    this.unrefCalls++;
  }
  ref() {
    this.refCalls++;
  }
  close() {
    this.closedCalled = true;
    this.destroyed = true;
    this.emit('close');
  }
  request(headers: Record<string, string | number>) {
    const stream = new FakeStream();
    this.requests.push({ headers, stream });
    const reply = this.replies.shift() ?? { status: 200 };
    if (!reply.hang) {
      setImmediate(() => {
        stream.emit('response', { ':status': reply.status });
        if (reply.reason) stream.emit('data', JSON.stringify({ reason: reply.reason }));
        stream.emit('end');
      });
    }
    return stream;
  }
}

function harness(replies: Reply[], cfg = makeConfig(), extra: { timeoutMs?: number } = {}) {
  let clock = 1_700_000_000_000;
  const sessions: FakeSession[] = [];
  const logs: string[] = [];
  const sender = new ApnsSender(cfg, {
    connect: (url: string) => {
      const s = new FakeSession(url, replies);
      sessions.push(s);
      return s as never;
    },
    now: () => clock,
    log: (l) => logs.push(l),
    env: {},
    ...extra,
  });
  return {
    sender,
    sessions,
    logs,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

function decodeJwt(jwt: string) {
  const [h, c, s] = jwt.split('.');
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString()),
    claims: JSON.parse(Buffer.from(c, 'base64url').toString()),
    signed: `${h}.${c}`,
    sig: Buffer.from(s, 'base64url'),
  };
}

const NOTE = { title: 'Needs your input', body: 'hello', type: 'waiting_for_input' };

describe('apnsConfigFromEnv', () => {
  it('accepts a raw PEM and a base64 PEM; defaults the topic', () => {
    const pem = makePem();
    const raw = apnsConfigFromEnv(
      { APNS_KEY_P8: pem, APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' },
      () => {}
    );
    const b64 = apnsConfigFromEnv(
      { APNS_KEY_P8: Buffer.from(pem).toString('base64'), APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' },
      () => {}
    );
    expect(raw?.topic).toBe('com.hexidecibel.companion');
    expect(b64?.keyId).toBe('K');
    expect(b64?.teamId).toBe('T');
    const custom = apnsConfigFromEnv(
      { APNS_KEY_P8: pem, APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T', APNS_TOPIC: 'x.y' },
      () => {}
    );
    expect(custom?.topic).toBe('x.y');
    const noTeam = apnsConfigFromEnv({ APNS_KEY_P8: pem, APNS_KEY_ID: 'K' }, () => {});
    expect(noTeam?.teamId).toBe('8NXF7SYHC3');
  });

  it('returns null and names only the missing keys', () => {
    const log = jest.fn();
    expect(apnsConfigFromEnv({ APNS_KEY_ID: 'secret-key-id' }, log)).toBeNull();
    const line = log.mock.calls.join('\n');
    expect(line).toContain('APNS_KEY_P8');
    expect(line).not.toContain('secret-key-id');
  });

  it('rejects an invalid key and a non P-256 key without logging the value', () => {
    const log = jest.fn();
    expect(
      apnsConfigFromEnv(
        {
          APNS_KEY_P8: Buffer.from('not-a-key').toString('base64'),
          APNS_KEY_ID: 'K',
          APNS_TEAM_ID: 'T',
        },
        log
      )
    ).toBeNull();
    const rsa = crypto
      .generateKeyPairSync('rsa', { modulusLength: 1024 })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    expect(
      apnsConfigFromEnv({ APNS_KEY_P8: rsa, APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' }, log)
    ).toBeNull();
    const all = log.mock.calls.join('\n');
    expect(all).not.toContain('bm90LWEta2V5');
    expect(all).not.toContain('PRIVATE KEY');
  });
});

describe('buildApnsBody', () => {
  it('carries aps alert, sound, thread-id and session fields', () => {
    const body = JSON.parse(buildApnsBody({ ...NOTE, sessionId: 's1', sessionName: 'proj' }, 123));
    expect(body.aps).toEqual({
      alert: { title: 'Needs your input', body: 'hello' },
      sound: 'default',
      'thread-id': 's1',
    });
    expect(body).toMatchObject({
      type: 'waiting_for_input',
      sessionId: 's1',
      sessionName: 'proj',
      timestamp: 123,
    });
  });

  it('stays within 4096 bytes', () => {
    const huge = 'é'.repeat(5000);
    const out = buildApnsBody({ title: huge, body: huge, sessionName: huge, sessionId: 's' }, 1);
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(APNS_MAX_PAYLOAD_BYTES);
    expect(() => JSON.parse(out)).not.toThrow();
  });
});

describe('ApnsSender', () => {
  it('refuses to run in sandbox mode', () => {
    expect(() => new ApnsSender(makeConfig(), { env: { COMPANION_SANDBOX: '1' } })).toThrow(
      /sandbox/i
    );
  });

  it('sends a well-formed request with a valid ES256 JWT', async () => {
    const pem = makePem();
    const h = harness([{ status: 200 }], makeConfig(pem));
    const r = await h.sender.deliver(TOKEN, 'production', { ...NOTE, sessionId: 'sess-1' });
    expect(r).toMatchObject({ outcome: 'sent', env: 'production', envChanged: false });
    expect(h.sessions[0].url).toBe(APNS_HOSTS.production);
    const { headers, stream } = h.sessions[0].requests[0];
    expect(headers[':method']).toBe('POST');
    expect(headers[':path']).toBe(`/3/device/${TOKEN}`);
    expect(headers['apns-topic']).toBe('com.hexidecibel.companion');
    expect(headers['apns-push-type']).toBe('alert');
    expect(headers['apns-priority']).toBe('10');
    expect(headers['apns-collapse-id']).toBe('sess-1');
    expect(Number(headers['apns-expiration'])).toBe(1_700_000_000 + 3600);
    expect(JSON.parse(stream.body).aps.alert.title).toBe('Needs your input');

    const jwt = decodeJwt(String(headers.authorization).replace(/^bearer /, ''));
    expect(jwt.header).toEqual({ alg: 'ES256', kid: 'KEYID12345' });
    expect(jwt.claims).toEqual({ iss: 'TEAM123456', iat: 1_700_000_000 });
    expect(jwt.sig.length).toBe(64); // IEEE P1363, not DER
    const pub = crypto.createPublicKey(pem);
    expect(
      crypto.verify(
        'sha256',
        Buffer.from(jwt.signed),
        { key: pub, dsaEncoding: 'ieee-p1363' },
        jwt.sig
      )
    ).toBe(true);
  });

  it('omits collapse-id without a session and uses the sandbox host', async () => {
    const h = harness([{ status: 200 }]);
    await h.sender.deliver(TOKEN, 'sandbox', NOTE);
    expect(h.sessions[0].url).toBe(APNS_HOSTS.sandbox);
    expect(h.sessions[0].requests[0].headers['apns-collapse-id']).toBeUndefined();
  });

  it('caches the JWT under 50 minutes and refreshes after', async () => {
    const h = harness([{ status: 200 }, { status: 200 }, { status: 200 }]);
    await h.sender.deliver(TOKEN, 'production', NOTE);
    h.advance(49 * 60_000);
    await h.sender.deliver(TOKEN, 'production', NOTE);
    h.advance(2 * 60_000);
    await h.sender.deliver(TOKEN, 'production', NOTE);
    const auth = h.sessions[0].requests.map((r) => r.headers.authorization);
    expect(auth[0]).toBe(auth[1]);
    expect(auth[2]).not.toBe(auth[1]);
  });

  it('reuses the HTTP/2 session, unrefs it, and rebuilds it after goaway / error', async () => {
    const h = harness([{ status: 200 }, { status: 200 }, { status: 200 }, { status: 200 }]);
    await h.sender.deliver(TOKEN, 'production', NOTE);
    await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(h.sessions).toHaveLength(1);
    expect(h.sessions[0].unrefCalls).toBeGreaterThan(0);
    h.sessions[0].emit('goaway');
    await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(h.sessions).toHaveLength(2);
    h.sessions[1].emit('error', new Error('boom'));
    await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(h.sessions).toHaveLength(3);
    h.sender.close();
  });

  it('maps 410 to drop', async () => {
    const h = harness([{ status: 410, reason: 'Unregistered' }]);
    expect((await h.sender.deliver(TOKEN, 'production', NOTE)).outcome).toBe('drop');
  });

  it('BadDeviceToken retries the other environment and reports the corrected env', async () => {
    const h = harness([{ status: 400, reason: 'BadDeviceToken' }, { status: 200 }]);
    const r = await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(r).toEqual(
      expect.objectContaining({ outcome: 'sent', env: 'sandbox', envChanged: true })
    );
    expect(h.sessions.map((s) => s.url)).toEqual([APNS_HOSTS.production, APNS_HOSTS.sandbox]);
  });

  it('BadDeviceToken on both environments drops the device', async () => {
    const h = harness([
      { status: 400, reason: 'BadDeviceToken' },
      { status: 400, reason: 'BadDeviceToken' },
    ]);
    expect((await h.sender.deliver(TOKEN, 'sandbox', NOTE)).outcome).toBe('drop');
  });

  it('topic / key problems are fatal-config: no drop, no env retry, logged loudly', async () => {
    for (const reason of ['DeviceTokenNotForTopic', 'TopicDisallowed']) {
      const h = harness([{ status: 400, reason }]);
      const r = await h.sender.deliver(TOKEN, 'production', NOTE);
      expect(r.outcome).toBe('fatal-config');
      expect(h.sessions).toHaveLength(1);
      expect(h.sessions[0].requests).toHaveLength(1);
      expect(h.logs.join('\n')).toContain(reason);
    }
  });

  it('a key not enabled for an environment (BadEnvironmentKeyInToken) is fatal-config', async () => {
    const h = harness([{ status: 403, reason: 'BadEnvironmentKeyInToken' }]);
    const r = await h.sender.deliver(TOKEN, 'sandbox', NOTE);
    expect(r.outcome).toBe('fatal-config');
    expect(h.logs.join('\n')).toContain('not enabled for sandbox');
    // After a production BadDeviceToken the device is kept, not dropped.
    const h2 = harness([
      { status: 400, reason: 'BadDeviceToken' },
      { status: 403, reason: 'BadEnvironmentKeyInToken' },
    ]);
    expect((await h2.sender.deliver(TOKEN, 'production', NOTE)).outcome).toBe('fatal-config');
  });

  it('sendOnce makes a single attempt with no fallback', async () => {
    const h = harness([{ status: 400, reason: 'BadDeviceToken' }]);
    expect(await h.sender.sendOnce(TOKEN, 'production', NOTE)).toMatchObject({
      outcome: 'wrong-env',
      reason: 'BadDeviceToken',
    });
    expect(h.sessions).toHaveLength(1);
  });

  it('InvalidProviderToken on a fresh JWT is fatal-config without a retry', async () => {
    const h = harness([{ status: 403, reason: 'InvalidProviderToken' }]);
    const r = await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(r.outcome).toBe('fatal-config');
    expect(h.sessions[0].requests).toHaveLength(1);
  });

  it('ExpiredProviderToken forces one JWT refresh (at most every 20 min) and retries once', async () => {
    const h = harness([
      { status: 200 },
      { status: 403, reason: 'ExpiredProviderToken' },
      { status: 200 },
      { status: 403, reason: 'ExpiredProviderToken' },
    ]);
    await h.sender.deliver(TOKEN, 'production', NOTE);
    h.advance(25 * 60_000);
    const r = await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(r.outcome).toBe('sent');
    const auth = h.sessions[0].requests.map((x) => x.headers.authorization);
    expect(auth[1]).toBe(auth[0]);
    expect(auth[2]).not.toBe(auth[1]);
    // A second expiry within 20 minutes of the forced refresh: no new token, no retry.
    h.advance(60_000);
    const r2 = await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(r2.outcome).toBe('retryable');
    expect(h.sessions[0].requests).toHaveLength(4);
  });

  it('429 and 5xx are retryable failures', async () => {
    const h = harness([
      { status: 429, reason: 'TooManyRequests' },
      { status: 503, reason: 'ServiceUnavailable' },
    ]);
    expect((await h.sender.deliver(TOKEN, 'production', NOTE)).outcome).toBe('retryable');
    expect((await h.sender.deliver(TOKEN, 'production', NOTE)).outcome).toBe('retryable');
  });

  it('times out a request that never answers', async () => {
    const h = harness([{ status: 0, hang: true }], makeConfig(), { timeoutMs: 20 });
    const r = await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(r.outcome).toBe('retryable');
    expect(h.sessions[0].requests[0].stream.closed).toBe(true);
  });

  it('never logs the full device token', async () => {
    const h = harness([{ status: 410, reason: 'Unregistered' }]);
    await h.sender.deliver(TOKEN, 'production', NOTE);
    expect(h.logs.join('\n')).not.toContain(TOKEN);
  });
});
