import { registerNotificationHandlers } from '../notifications';
import type { HandlerContext, AuthenticatedClient } from '../../handler-context';

function makeCtx(apnsConfigured = true) {
  const sent: Array<Record<string, unknown>> = [];
  const registerDevice = jest.fn();
  const ctx = {
    send: (_ws: unknown, r: Record<string, unknown>) => sent.push(r),
    push: { registerDevice, apnsConfigured },
  } as unknown as HandlerContext;
  return { ctx, sent, registerDevice };
}

const client = () => ({ id: 'c1', ws: {} }) as unknown as AuthenticatedClient;
const HEX = 'AB'.repeat(32);

describe('register_push', () => {
  beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('stores an APNs token lower-cased with its env and platform', () => {
    const { ctx, sent, registerDevice } = makeCtx();
    registerNotificationHandlers(ctx).register_push(
      client(),
      { deviceId: 'web-1', fcmToken: HEX, tokenType: 'apns', apnsEnv: 'sandbox', platform: 'ios' },
      'r1'
    );
    expect(registerDevice).toHaveBeenCalledWith('web-1', HEX.toLowerCase(), {
      tokenType: 'apns',
      apnsEnv: 'sandbox',
      platform: 'ios',
    });
    expect(sent[0]).toMatchObject({
      type: 'push_registered',
      success: true,
      payload: { apnsConfigured: true },
      requestId: 'r1',
    });
  });

  it('defaults the APNs env to production and never logs the full token', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const { ctx, registerDevice } = makeCtx(false);
    registerNotificationHandlers(ctx).register_push(
      client(),
      { deviceId: 'd', fcmToken: HEX, tokenType: 'apns', apnsEnv: 'bogus' },
      'r'
    );
    expect(registerDevice.mock.calls[0][2]).toMatchObject({ apnsEnv: 'production' });
    expect(log.mock.calls.join('\n')).not.toContain(HEX.toLowerCase());
    expect(log.mock.calls.join('\n')).toContain('type=apns');
  });

  it('rejects a malformed APNs token', () => {
    const { ctx, sent, registerDevice } = makeCtx();
    registerNotificationHandlers(ctx).register_push(
      client(),
      { deviceId: 'd', fcmToken: 'not-hex-token', tokenType: 'apns' },
      'r'
    );
    expect(registerDevice).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({ success: false, error: 'Invalid APNs token' });
  });

  it('keeps legacy payloads working (no tokenType, Expo / FCM inferred)', () => {
    const { ctx, sent, registerDevice } = makeCtx();
    const h = registerNotificationHandlers(ctx);
    h.register_push(client(), { deviceId: 'a', fcmToken: 'fcm-token' }, 'r1');
    h.register_push(
      client(),
      { deviceId: 'b', fcmToken: 'ExponentPushToken[x]', tokenType: 'fcm' },
      'r2'
    );
    expect(registerDevice.mock.calls[0]).toEqual([
      'a',
      'fcm-token',
      { tokenType: 'fcm', apnsEnv: undefined, platform: undefined },
    ]);
    expect(registerDevice.mock.calls[1][2]).toMatchObject({ tokenType: 'expo' });
    expect(sent.every((s) => s.success === true && s.payload === undefined)).toBe(true);
  });

  it('reports a missing token or deviceId', () => {
    const { ctx, sent } = makeCtx();
    registerNotificationHandlers(ctx).register_push(client(), { deviceId: 'a' }, 'r');
    expect(sent[0]).toMatchObject({ success: false, error: 'Missing fcmToken or deviceId' });
  });
});
