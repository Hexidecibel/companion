import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const addPluginListener = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...a: unknown[]) => invoke(...a),
  addPluginListener: (...a: unknown[]) => addPluginListener(...a),
}));

const sendRequest = vi.fn();
vi.mock('../ConnectionManager', () => ({
  connectionManager: {
    getConnection: () => ({ isConnected: () => true, sendRequest: (...a: unknown[]) => sendRequest(...a) }),
    getSnapshots: () => [{ serverId: 's1', state: { status: 'connected' } }],
  },
}));

import {
  getCurrentToken,
  getToken,
  registerWithServer,
  resetPushState,
  startTokenRefreshListener,
} from '../push';
import { setNativeEnv } from '../../test/nativeEnv';

const APNS_HEX = 'ab'.repeat(32);

describe('push service', () => {
  beforeEach(() => {
    localStorage.clear();
    resetPushState();
    invoke.mockReset();
    addPluginListener.mockReset();
    sendRequest.mockReset();
    sendRequest.mockResolvedValue({ success: true });
  });
  afterEach(() => {
    resetPushState();
    setNativeEnv('browser');
  });

  it('is a no-op in the browser', async () => {
    setNativeEnv('browser');
    expect(await getToken()).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('iOS: registers an APNs token with its type, environment and platform', async () => {
    setNativeEnv('ios');
    invoke.mockImplementation(async (cmd: string) =>
      cmd === 'plugin:fcm|get_push_token' ? { token: APNS_HEX, type: 'apns', env: 'sandbox', platform: 'ios' } : null
    );
    expect(await getToken()).toBe(APNS_HEX);
    expect(await registerWithServer('s1')).toBe(true);
    expect(sendRequest).toHaveBeenCalledWith('register_push', {
      deviceId: expect.stringMatching(/^web-/),
      fcmToken: APNS_HEX,
      tokenType: 'apns',
      apnsEnv: 'sandbox',
      platform: 'ios',
    });
  });

  it('Android: registers an FCM token without apnsEnv', async () => {
    setNativeEnv('android');
    invoke.mockResolvedValue({ token: 'fcm-token-1', type: 'fcm', platform: 'android' });
    await getToken();
    await registerWithServer('s1');
    const payload = sendRequest.mock.calls[0][1];
    expect(payload).toMatchObject({ fcmToken: 'fcm-token-1', tokenType: 'fcm', platform: 'android' });
    expect(payload).not.toHaveProperty('apnsEnv');
  });

  it('falls back to get_fcm_token when the native side is older', async () => {
    setNativeEnv('android');
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'plugin:fcm|get_push_token') throw new Error('unknown command');
      return 'legacy-token';
    });
    expect(await getToken()).toBe('legacy-token');
    await registerWithServer('s1');
    expect(sendRequest.mock.calls[0][1]).toMatchObject({ fcmToken: 'legacy-token', tokenType: 'fcm' });
  });

  it('listens for token refresh through addPluginListener and re-registers', async () => {
    setNativeEnv('ios');
    let handler: ((p: unknown) => void) | undefined;
    addPluginListener.mockImplementation(async (_plugin: string, _event: string, cb: (p: unknown) => void) => {
      handler = cb;
      return { unregister: async () => {} };
    });
    await startTokenRefreshListener();
    expect(addPluginListener).toHaveBeenCalledWith('fcm', 'tokenRefresh', expect.any(Function));
    handler!({ token: APNS_HEX, type: 'apns', env: 'production' });
    expect(getCurrentToken()).toBe(APNS_HEX);
    await vi.waitFor(() => expect(sendRequest).toHaveBeenCalled());
    expect(sendRequest.mock.calls[0][1]).toMatchObject({ tokenType: 'apns', apnsEnv: 'production' });
  });
});
