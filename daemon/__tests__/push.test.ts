import { PushNotificationService, deviceTokenType } from '../src/push';
import { NotificationStore } from '../src/notification-store';
import type { ApnsDeliverer, ApnsDeliveryResult } from '../src/apns';

// Mock fs
jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(false),
  readFileSync: jest.fn(),
  writeFileSync: jest.fn(),
  mkdirSync: jest.fn(),
}));

// Mock firebase-admin
jest.mock('firebase-admin', () => ({
  initializeApp: jest.fn(),
  credential: {
    cert: jest.fn(),
  },
  messaging: jest.fn(() => ({
    sendEachForMulticast: jest.fn().mockResolvedValue({
      successCount: 1,
      responses: [{ success: true }],
    }),
  })),
}));

// Mock fetch for Expo push
global.fetch = jest.fn().mockResolvedValue({
  json: () => Promise.resolve({ data: [{ status: 'ok' }] }),
});

describe('PushNotificationService', () => {
  let pushService: PushNotificationService;
  let store: NotificationStore;

  beforeEach(() => {
    jest.clearAllMocks();
    store = new NotificationStore('/nonexistent/companion-push-test');
    pushService = new PushNotificationService(undefined, 60000, store);
  });

  describe('device registration', () => {
    it('should register a device', () => {
      pushService.registerDevice('device-1', 'token-123');
      expect(pushService.getRegisteredDeviceCount()).toBe(1);
    });

    it('should unregister a device', () => {
      pushService.registerDevice('device-1', 'token-123');
      pushService.unregisterDevice('device-1');
      expect(pushService.getRegisteredDeviceCount()).toBe(0);
    });

    it('should update device last seen', () => {
      pushService.registerDevice('device-1', 'token-123');
      pushService.updateDeviceLastSeen('device-1');
    });
  });

  describe('sendToAllDevices', () => {
    it('should not send if no devices registered', () => {
      pushService.sendToAllDevices('Test message', 'waiting_for_input');
      expect(fetch).not.toHaveBeenCalled();
    });

    it('should send to registered Expo device', async () => {
      pushService.registerDevice('device-1', 'ExponentPushToken[abc123]');
      pushService.sendToAllDevices('Test message', 'waiting_for_input');
      await Promise.resolve();
      expect(fetch).toHaveBeenCalled();
    });

    it('should truncate long preview messages', async () => {
      pushService.registerDevice('device-1', 'ExponentPushToken[abc123]');
      const longMessage = 'x'.repeat(300);
      pushService.sendToAllDevices(longMessage, 'waiting_for_input');
      await Promise.resolve();
      expect(fetch).toHaveBeenCalled();
      const callArgs = (fetch as jest.Mock).mock.calls[0];
      const body = JSON.parse(callArgs[1].body);
      expect(body[0].body.length).toBeLessThanOrEqual(200);
    });
  });

  describe('delivery results', () => {
    it('reports FCM tokens as failed (and warns once) when Firebase is not set up', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      pushService.registerDevice('phone', 'fYrr-fcm-token');
      const r1 = await pushService.sendConsolidatedNotification('T', 'B');
      const r2 = await pushService.sendToAllDevices('x', 'waiting_for_input');
      expect(r1).toEqual({ sent: 0, failed: 1 });
      expect(r2).toEqual({ sent: 0, failed: 1 });
      expect(fetch).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('counts Expo successes', async () => {
      pushService.registerDevice('d1', 'ExponentPushToken[abc]');
      const r = await pushService.sendConsolidatedNotification('T', 'B');
      expect(r).toEqual({ sent: 1, failed: 0 });
    });

    it('returns nothing sent when no devices are registered', async () => {
      expect(await pushService.sendConsolidatedNotification('T', 'B')).toEqual({
        sent: 0,
        failed: 0,
      });
    });

    it('the test notification reports FCM tokens as failed without Firebase', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      pushService.registerDevice('phone', 'fYrr-fcm-token');
      expect(await pushService.sendTestNotification()).toEqual({ sent: 0, failed: 1 });
    });
  });

  describe('isEnabled', () => {
    it('should return true', () => {
      expect(pushService.isEnabled()).toBe(true);
    });
  });

  describe('APNs routing', () => {
    const HEX = 'ab'.repeat(32);
    const HEX2 = 'cd'.repeat(32);

    function fakeApns(results: Partial<ApnsDeliveryResult>[] = []): ApnsDeliverer & {
      deliver: jest.Mock;
    } {
      const deliver = jest.fn(async (_t: string, env: 'production' | 'sandbox') => ({
        outcome: 'sent' as const,
        env,
        envChanged: false,
        ...(results.shift() ?? {}),
      }));
      return { deliver, close: jest.fn() } as never;
    }

    it('infers the token type for legacy rows', () => {
      expect(deviceTokenType({ token: 'ExponentPushToken[x]' })).toBe('expo');
      expect(deviceTokenType({ token: 'fcm-abc' })).toBe('fcm');
      expect(deviceTokenType({ token: HEX, tokenType: 'apns' })).toBe('apns');
    });

    it('sends iOS devices through APNs and FCM / Expo as before, with combined counts', async () => {
      const apns = fakeApns();
      const svc = new PushNotificationService(undefined, 1, store, { apnsSender: apns });
      expect(svc.apnsConfigured).toBe(true);
      svc.registerDevice('iphone', HEX, { tokenType: 'apns', apnsEnv: 'sandbox', platform: 'ios' });
      svc.registerDevice('old-android', 'ExponentPushToken[abc]');
      const r = await svc.sendConsolidatedNotification('Title', 'Body', {
        sessionId: 's1',
        sessionName: 'proj',
      });
      expect(r).toEqual({ sent: 2, failed: 0 });
      expect(apns.deliver).toHaveBeenCalledWith(HEX, 'sandbox', {
        title: 'Title',
        body: 'Body',
        type: 'waiting_for_input',
        sessionId: 's1',
        sessionName: 'proj',
      });
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('a device with no tokenType still goes to FCM, not APNs', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const apns = fakeApns();
      const svc = new PushNotificationService(undefined, 1, store, { apnsSender: apns });
      svc.registerDevice('android', 'fcm-token');
      expect(await svc.sendTestNotification()).toEqual({ sent: 0, failed: 1 });
      expect(apns.deliver).not.toHaveBeenCalled();
    });

    it('unconfigured APNs warns once and counts iOS devices as failed', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const svc = new PushNotificationService(undefined, 1, store, { apns: null });
      expect(svc.apnsConfigured).toBe(false);
      svc.registerDevice('iphone', HEX, { tokenType: 'apns' });
      expect(await svc.sendConsolidatedNotification('T', 'B')).toEqual({ sent: 0, failed: 1 });
      expect(await svc.sendTestNotification()).toEqual({ sent: 0, failed: 1 });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(svc.getRegisteredDeviceCount()).toBe(1);
    });

    it('drops a dead APNs token and saves a corrected environment', async () => {
      const apns = fakeApns([
        { outcome: 'drop' },
        { outcome: 'sent', env: 'sandbox', envChanged: true },
      ]);
      const svc = new PushNotificationService(undefined, 1, store, { apnsSender: apns });
      svc.registerDevice('gone', HEX, { tokenType: 'apns' });
      svc.registerDevice('dev', HEX2, { tokenType: 'apns', apnsEnv: 'production' });
      const r = await svc.sendTestNotification();
      expect(r).toEqual({ sent: 1, failed: 1 });
      expect(store.getDevice('gone')).toBeUndefined();
      expect(store.getDevice('dev')?.apnsEnv).toBe('sandbox');
    });

    it('fatal-config and retryable failures keep the device', async () => {
      const apns = fakeApns([{ outcome: 'fatal-config' }, { outcome: 'retryable' }]);
      const svc = new PushNotificationService(undefined, 1, store, { apnsSender: apns });
      svc.registerDevice('a', HEX, { tokenType: 'apns' });
      svc.registerDevice('b', HEX2, { tokenType: 'apns' });
      expect(await svc.sendTestNotification()).toEqual({ sent: 0, failed: 2 });
      expect(svc.getRegisteredDeviceCount()).toBe(2);
    });

    it('a disabled (sandbox) service never registers or sends to APNs', async () => {
      const apns = fakeApns();
      const svc = new PushNotificationService(undefined, 1, store, {
        disabled: true,
        apnsSender: apns,
      });
      svc.registerDevice('iphone', HEX, { tokenType: 'apns' });
      store.setDevice({
        token: HEX,
        deviceId: 'x',
        registeredAt: 1,
        lastSeen: 1,
        tokenType: 'apns',
      });
      expect(await svc.sendConsolidatedNotification('T', 'B')).toEqual({ sent: 0, failed: 0 });
      expect(await svc.sendTestNotification()).toEqual({ sent: 0, failed: 0 });
      expect(apns.deliver).not.toHaveBeenCalled();
      expect(svc.apnsConfigured).toBe(false);
    });
  });
});
