import * as admin from 'firebase-admin';
import * as fs from 'fs';
import { NotificationEventType, PushTokenType, RegisteredDevice } from './types';
import { NotificationStore } from './notification-store';
import { ApnsConfig, ApnsDeliverer, ApnsSender } from './apns';

/**
 * A device's token type. Only `apns` is taken from the stored / reported type
 * (rows from older daemons have none, and old clients said 'fcm' for every
 * token); otherwise the Expo prefix decides, else FCM.
 */
export function deviceTokenType(d: Pick<RegisteredDevice, 'token' | 'tokenType'>): PushTokenType {
  if (d.tokenType === 'apns') return 'apns';
  return d.token.startsWith('ExponentPushToken') ? 'expo' : 'fcm';
}

export interface DeviceRegistrationMeta {
  tokenType?: PushTokenType;
  apnsEnv?: 'production' | 'sandbox';
  platform?: string;
}

interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, string>;
  sound?: 'default' | null;
  badge?: number;
  channelId?: string;
  priority?: 'default' | 'normal' | 'high';
}

interface ExpoPushResponse {
  data: Array<{
    status: 'ok' | 'error';
    id?: string;
    message?: string;
    details?: { error: string };
  }>;
}

/** Outcome of one send: how many device tokens the provider accepted / rejected. */
export interface PushSendResult {
  sent: number;
  failed: number;
}

const NOTHING_SENT: PushSendResult = { sent: 0, failed: 0 };

export class PushNotificationService {
  private store: NotificationStore;
  private firebaseInitialized: boolean = false;
  /** FCM tokens are registered but Firebase is not set up: warned once per process. */
  private warnedNoFirebase = false;
  /** APNs (iOS) sender; null when the APNS_* env is not configured. */
  private apns: ApnsDeliverer | null = null;
  private warnedNoApns = false;
  /** Sandbox daemons never register devices or send pushes (no duplicates on the phone). */
  private readonly disabled: boolean;

  constructor(
    credentialsPath: string | undefined,
    _pushDelayMs: number,
    store: NotificationStore,
    opts: {
      disabled?: boolean;
      /** From apnsConfigFromEnv(); ignored when disabled. */
      apns?: ApnsConfig | null;
      /** Tests: a ready sender instead of building one from `apns`. */
      apnsSender?: ApnsDeliverer;
    } = {}
  ) {
    this.store = store;
    this.disabled = opts.disabled === true;
    if (this.disabled) {
      console.log('Push notifications: disabled (sandbox mode)');
      return;
    }

    if (opts.apnsSender) {
      this.apns = opts.apnsSender;
    } else if (opts.apns) {
      try {
        this.apns = new ApnsSender(opts.apns);
        console.log(
          `Push notifications: APNs configured (team ${opts.apns.teamId}, topic ${opts.apns.topic})`
        );
      } catch (err) {
        console.error('Push notifications: APNs disabled:', (err as Error).message);
      }
    } else {
      console.log('Push notifications: APNs not configured (iOS devices get no remote push)');
    }

    // Initialize Firebase if credentials provided
    if (credentialsPath && fs.existsSync(credentialsPath)) {
      try {
        const serviceAccount = JSON.parse(fs.readFileSync(credentialsPath, 'utf-8'));
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
        });
        this.firebaseInitialized = true;
        console.log('Push notifications: Firebase Admin SDK initialized');
      } catch (err) {
        console.error('Push notifications: Failed to initialize Firebase:', err);
        console.log('Push notifications: Falling back to Expo Push');
      }
    } else {
      console.log('Push notifications: No Firebase credentials, using Expo Push');
    }
  }

  getStore(): NotificationStore {
    return this.store;
  }

  get isDisabled(): boolean {
    return this.disabled;
  }

  /** True when iOS (APNs) devices can be reached from this daemon. */
  get apnsConfigured(): boolean {
    return this.apns !== null;
  }

  registerDevice(deviceId: string, pushToken: string, meta: DeviceRegistrationMeta = {}): void {
    if (this.disabled) {
      console.log(
        `Push notifications: ignoring device registration from ${deviceId} (sandbox mode)`
      );
      return;
    }
    this.store.setDevice({
      token: pushToken,
      deviceId,
      registeredAt: Date.now(),
      lastSeen: Date.now(),
      ...(meta.tokenType ? { tokenType: meta.tokenType } : {}),
      ...(meta.tokenType === 'apns' && meta.apnsEnv ? { apnsEnv: meta.apnsEnv } : {}),
      ...(meta.platform ? { platform: meta.platform } : {}),
    });
    console.log(`Push notifications: Registered device ${deviceId}`);
  }

  unregisterDevice(deviceId: string): void {
    this.store.removeDevice(deviceId);
    console.log(`Push notifications: Unregistered device ${deviceId}`);
  }

  updateDeviceLastSeen(deviceId: string): void {
    this.store.updateDeviceLastSeen(deviceId);
  }

  /**
   * Send push notification to ALL registered devices unconditionally.
   * Called by escalation service when push timer fires.
   */
  sendToAllDevices(
    preview: string,
    eventType: NotificationEventType,
    sessionId?: string,
    sessionName?: string
  ): Promise<PushSendResult> {
    if (this.disabled) return Promise.resolve({ ...NOTHING_SENT });
    const allDevices = this.store.getDevices();
    if (allDevices.length === 0) {
      console.log('Push notifications: No devices registered, skipping');
      return Promise.resolve({ ...NOTHING_SENT });
    }

    const title = this.getTitleForEvent(eventType);

    console.log(`Push notifications: Sending to ${allDevices.length} device(s) for ${eventType}`);
    return this.sendNotifications(preview, allDevices, sessionId, sessionName, title);
  }

  getTitleForEvent(eventType: NotificationEventType): string {
    switch (eventType) {
      case 'needs_input':
        return 'Needs your input';
      case 'waiting_for_input':
        return 'Waiting for input';
      case 'error_detected':
        return 'Ended with an error';
      case 'session_completed':
        return 'Session completed';
      case 'worker_waiting':
        return 'Worker needs input';
      case 'worker_error':
        return 'Worker error';
      case 'work_group_ready':
        return 'Work group ready to merge';
      case 'usage_warning':
        return 'Usage warning';
    }
  }

  /**
   * FCM tokens can only go through Firebase. Without it they are dropped: say
   * so once (instead of pretending they were sent) and count them as failed.
   */
  private noFirebase(fcmCount: number): PushSendResult {
    if (!this.warnedNoFirebase) {
      this.warnedNoFirebase = true;
      console.warn(
        `Push notifications: ${fcmCount} FCM device token(s) registered but Firebase is not initialized ` +
          '(set fcm_credentials_path in config.json): FCM pushes are NOT delivered'
      );
    }
    return { sent: 0, failed: fcmCount };
  }

  /** Same as noFirebase() for iOS devices when APNS_* is not configured. */
  private noApns(count: number): PushSendResult {
    if (!this.warnedNoApns) {
      this.warnedNoApns = true;
      console.warn(
        `Push notifications: ${count} iOS (APNs) device(s) registered but APNs is not configured ` +
          '(APNS_KEY_P8 / APNS_KEY_ID / APNS_TEAM_ID): iOS pushes are NOT delivered'
      );
    }
    return { sent: 0, failed: count };
  }

  private async sendViaApns(
    devices: RegisteredDevice[],
    apns: ApnsDeliverer,
    preview: string,
    title: string,
    sessionId?: string,
    sessionName?: string
  ): Promise<PushSendResult> {
    const results = await Promise.all(
      devices.map(async (d) => {
        try {
          const env = d.apnsEnv === 'sandbox' ? 'sandbox' : 'production';
          const r = await apns.deliver(d.token, env, {
            title,
            body: preview,
            type: 'waiting_for_input',
            sessionId,
            sessionName,
          });
          if (r.outcome === 'sent' && r.envChanged) {
            this.store.updateDevice(d.deviceId, { apnsEnv: r.env });
            console.log(`Push notifications (APNs): device ${d.deviceId} is ${r.env}; saved`);
          } else if (r.outcome === 'drop') {
            this.unregisterDevice(d.deviceId);
          }
          return r.outcome === 'sent';
        } catch (err) {
          console.error('Push notifications (APNs): Error sending:', (err as Error).message);
          return false;
        }
      })
    );
    const sent = results.filter(Boolean).length;
    console.log(`Push notifications (APNs): Sent to ${sent}/${devices.length} devices`);
    return { sent, failed: devices.length - sent };
  }

  private async sendNotifications(
    preview: string,
    devices: RegisteredDevice[],
    sessionId?: string,
    sessionName?: string,
    title?: string
  ): Promise<PushSendResult> {
    if (devices.length === 0) return { ...NOTHING_SENT };

    const truncatedPreview = preview.length > 200 ? preview.substring(0, 197) + '...' : preview;
    const notificationTitle = title || 'Waiting for input';

    const tokensOf = (type: PushTokenType) =>
      devices.filter((d) => deviceTokenType(d) === type).map((d) => d.token);
    const fcmTokens = tokensOf('fcm');
    const expoTokens = tokensOf('expo');
    const apnsDevices = devices.filter((d) => deviceTokenType(d) === 'apns');
    const total: PushSendResult = { sent: 0, failed: 0 };
    const add = (r: PushSendResult) => {
      total.sent += r.sent;
      total.failed += r.failed;
    };

    if (fcmTokens.length > 0) {
      add(
        this.firebaseInitialized
          ? await this.sendViaFirebase(
              truncatedPreview,
              fcmTokens,
              sessionId,
              sessionName,
              notificationTitle
            )
          : this.noFirebase(fcmTokens.length)
      );
    }

    if (expoTokens.length > 0) {
      add(
        await this.sendViaExpo(
          truncatedPreview,
          expoTokens,
          sessionId,
          sessionName,
          notificationTitle
        )
      );
    }

    if (apnsDevices.length > 0) {
      add(
        this.apns
          ? await this.sendViaApns(
              apnsDevices,
              this.apns,
              truncatedPreview,
              notificationTitle,
              sessionId,
              sessionName
            )
          : this.noApns(apnsDevices.length)
      );
    }
    return total;
  }

  private async sendViaFirebase(
    preview: string,
    tokens: string[],
    sessionId?: string,
    sessionName?: string,
    title?: string
  ): Promise<PushSendResult> {
    const data: Record<string, string> = {
      type: 'waiting_for_input',
      preview,
      timestamp: Date.now().toString(),
    };
    if (sessionId) data.sessionId = sessionId;
    if (sessionName) data.sessionName = sessionName;

    const message: admin.messaging.MulticastMessage = {
      tokens,
      notification: {
        title: title || 'Waiting for input',
        body: preview,
      },
      data,
      android: {
        priority: 'high',
        notification: {
          channelId: 'input_waiting',
          sound: 'default',
        },
      },
    };

    try {
      const response = await admin.messaging().sendEachForMulticast(message);
      console.log(
        `Push notifications (FCM): Sent to ${response.successCount}/${tokens.length} devices`
      );

      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          console.error(
            `Push notifications (FCM): Failed for token ${tokens[idx].substring(0, 20)}...: ${resp.error?.code} - ${resp.error?.message}`
          );
          if (resp.error?.code === 'messaging/registration-token-not-registered') {
            const allDevices = this.store.getDevices();
            const device = allDevices.find((d) => d.token === tokens[idx]);
            if (device) {
              this.unregisterDevice(device.deviceId);
            }
          }
        }
      });
      return { sent: response.successCount, failed: tokens.length - response.successCount };
    } catch (err) {
      console.error('Push notifications (FCM): Error sending:', err);
      return { sent: 0, failed: tokens.length };
    }
  }

  private async sendViaExpo(
    preview: string,
    tokens: string[],
    sessionId?: string,
    sessionName?: string,
    title?: string
  ): Promise<PushSendResult> {
    const notifData: Record<string, string> = {
      type: 'waiting_for_input',
      preview,
      timestamp: Date.now().toString(),
    };
    if (sessionId) notifData.sessionId = sessionId;
    if (sessionName) notifData.sessionName = sessionName;

    const messages: ExpoPushMessage[] = tokens.map((token) => ({
      to: token,
      title: title || 'Waiting for input',
      body: preview,
      data: notifData,
      sound: 'default',
      badge: 1,
      channelId: 'input_waiting',
      priority: 'high',
    }));

    try {
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
      });

      const result = (await response.json()) as ExpoPushResponse;

      let successCount = 0;
      result.data.forEach((ticket, idx) => {
        if (ticket.status === 'ok') {
          successCount++;
        } else if (ticket.details?.error === 'DeviceNotRegistered') {
          const allDevices = this.store.getDevices();
          const device = allDevices.find((d) => d.token === tokens[idx]);
          if (device) {
            this.unregisterDevice(device.deviceId);
          }
        }
      });

      console.log(`Push notifications (Expo): Sent to ${successCount}/${tokens.length} devices`);
      return { sent: successCount, failed: tokens.length - successCount };
    } catch (err) {
      console.error('Push notifications (Expo): Error sending:', err);
      return { sent: 0, failed: tokens.length };
    }
  }

  /**
   * Send a consolidated notification to all devices with custom title/body.
   * Used by escalation service to batch multiple events into one push.
   */
  sendConsolidatedNotification(
    title: string,
    body: string,
    target: { sessionId?: string; sessionName?: string } = {}
  ): Promise<PushSendResult> {
    if (this.disabled) return Promise.resolve({ ...NOTHING_SENT });
    const allDevices = this.store.getDevices();
    if (allDevices.length === 0) {
      console.log('Push notifications: No devices registered, skipping consolidated');
      return Promise.resolve({ ...NOTHING_SENT });
    }

    console.log(
      `Push notifications: Sending consolidated to ${allDevices.length} device(s): ${title}`
    );
    return this.sendNotifications(body, allDevices, target.sessionId, target.sessionName, title);
  }

  /**
   * Send a test push notification to all registered devices.
   */
  async sendTestNotification(): Promise<{ sent: number; failed: number }> {
    if (this.disabled) return { sent: 0, failed: 0 };
    const devices = this.store.getDevices();
    if (devices.length === 0) return { sent: 0, failed: 0 };

    const preview = 'This is a test notification from Companion.';
    const title = 'Test Notification';

    const { sent, failed } = await this.sendNotifications(
      preview,
      devices,
      undefined,
      undefined,
      title
    );

    console.log(`Push notifications: Test sent to ${sent} device(s), ${failed} failed`);
    return { sent, failed };
  }

  isEnabled(): boolean {
    return true;
  }

  getRegisteredDeviceCount(): number {
    return this.store.getDeviceCount();
  }
}
