import {
  sanitizeClientInfo,
  sanitizeReconnectReason,
  formatClientInfoLine,
  formatDisconnectLine,
  formatReconnectReasonLine,
  isClientDead,
} from '../log';

describe('connection log helpers', () => {
  describe('sanitizeClientInfo', () => {
    it('keeps known string fields, trimmed and capped', () => {
      const info = sanitizeClientInfo({
        platform: 'android',
        appVersion: '1.0.640',
        deviceLabel: 'x'.repeat(300),
        token: 'secret',
      });
      expect(info).toEqual({
        platform: 'android',
        appVersion: '1.0.640',
        deviceLabel: 'x'.repeat(80),
      });
      expect(JSON.stringify(info)).not.toContain('secret');
    });

    it('strips control characters and quotes; drops non-strings', () => {
      expect(sanitizeClientInfo({ platform: 'a\nb"c', appVersion: 7 })).toEqual({
        platform: 'abc',
      });
    });

    it('returns undefined for junk or empty input', () => {
      expect(sanitizeClientInfo(undefined)).toBeUndefined();
      expect(sanitizeClientInfo('android')).toBeUndefined();
      expect(sanitizeClientInfo({})).toBeUndefined();
    });
  });

  describe('sanitizeReconnectReason', () => {
    it('keeps valid fields', () => {
      expect(
        sanitizeReconnectReason({
          trigger: 'onclose',
          closeCode: 1006,
          wasClean: false,
          silentMs: 1234.6,
          downMs: 900,
          attempts: 2,
          detail: 'gone',
        })
      ).toEqual({
        trigger: 'onclose',
        closeCode: 1006,
        wasClean: false,
        silentMs: 1235,
        downMs: 900,
        attempts: 2,
        detail: 'gone',
      });
    });

    it('maps an unknown trigger to other and drops bad numbers', () => {
      expect(
        sanitizeReconnectReason({
          trigger: 'nope',
          silentMs: -5,
          closeCode: 'x',
          hiddenMs: Infinity,
        })
      ).toEqual({
        trigger: 'other',
      });
    });

    it('returns null for non-objects', () => {
      expect(sanitizeReconnectReason(null)).toBeNull();
      expect(sanitizeReconnectReason('onclose')).toBeNull();
    });
  });

  describe('formatClientInfoLine', () => {
    it('logs platform, version, device, peer, xff and UA, never a token', () => {
      const line = formatClientInfoLine({
        id: 'c1',
        clientInfo: { platform: 'android', appVersion: '1.0.640', deviceLabel: 'Pixel 8' },
        remoteAddress: '192.168.1.17',
        forwardedFor: '10.0.0.5',
        userAgent: 'Mozilla/5.0 (Linux; Android 14)',
        authKind: 'device',
      });
      expect(line).toBe(
        'WebSocket: Client info (c1) platform=android app=1.0.640 device="Pixel 8" auth=device peer=192.168.1.17 xff=10.0.0.5 ua="Mozilla/5.0 (Linux; Android 14)"'
      );
    });

    it('marks missing fields with -', () => {
      expect(formatClientInfoLine({ id: 'c2' })).toBe(
        'WebSocket: Client info (c2) platform=- app=- device=- auth=- peer=- xff=- ua=-'
      );
    });
  });

  describe('formatDisconnectLine', () => {
    const now = 1_000_000;
    it('includes duration, silence, pong age and presence', () => {
      const line = formatDisconnectLine(
        {
          id: 'c1',
          connectedAt: now - 125_000,
          lastMessageAt: now - 45_000,
          lastPongTime: now - 50_000,
          presence: { visible: false, at: now - 60_000 },
          clientInfo: { platform: 'android' },
        },
        1006,
        '',
        now
      );
      expect(line).toBe(
        'WebSocket: Client disconnected (c1) code=1006 reason=none dur=125s lastMsg=45s lastPong=50s presence=hidden@60s platform=android'
      );
    });

    it('handles a client that never sent anything', () => {
      expect(
        formatDisconnectLine(
          { id: 'c2', connectedAt: now - 2000, lastPongTime: now - 2000 },
          1000,
          'bye',
          now
        )
      ).toBe(
        'WebSocket: Client disconnected (c2) code=1000 reason=bye dur=2s lastMsg=- lastPong=2s presence=- platform=-'
      );
    });
  });

  it('formatReconnectReasonLine lists the fields present', () => {
    expect(
      formatReconnectReasonLine(
        'c1',
        { trigger: 'pong-timeout', silentMs: 41_000, downMs: 1500, attempts: 1 },
        { platform: 'browser' }
      )
    ).toBe(
      'WebSocket: Client reconnect reason (c1) trigger=pong-timeout silent=41s down=1.5s attempts=1 platform=browser'
    );
    expect(
      formatReconnectReasonLine('c2', {
        trigger: 'onclose',
        closeCode: 1006,
        wasClean: false,
        hiddenMs: 0,
      })
    ).toBe(
      'WebSocket: Client reconnect reason (c2) trigger=onclose code=1006 clean=false hidden=0s platform=-'
    );
  });

  describe('isClientDead', () => {
    it('counts any inbound message as proof of life', () => {
      expect(isClientDead({ lastPongTime: 0, lastMessageAt: 50_000 }, 100_000, 60_000)).toBe(false);
      expect(isClientDead({ lastPongTime: 30_000, lastMessageAt: 20_000 }, 100_000, 60_000)).toBe(
        true
      );
      expect(isClientDead({ lastPongTime: 45_000 }, 100_000, 60_000)).toBe(false);
    });
  });
});
