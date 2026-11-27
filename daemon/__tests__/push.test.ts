import { PushNotificationService } from '../src/push';
import { NotificationStore } from '../src/notification-store';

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
});
