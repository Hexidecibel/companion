/**
 * Unified push notification service.
 *
 * Platform behavior:
 * - Tauri Android: the fcm plugin returns an FCM token; the daemon sends via Firebase.
 * - Tauri iOS: the same plugin returns a native APNs device token (hex) plus the
 *   APNs environment from the provisioning profile; the daemon talks to APNs
 *   directly (no Firebase on iOS).
 * - Tauri desktop / browser: no remote push, local notifications only.
 *
 * Daemon protocol:
 *   register_push { deviceId, fcmToken, tokenType: 'fcm' | 'apns', apnsEnv?, platform? }
 * (`fcmToken` is the historical field name and carries any token type.)
 */

import { isTauriMobile } from '../utils/platform';
import { connectionManager } from './ConnectionManager';
import { DEVICE_ID_KEY } from './storageKeys';

export type PushTokenType = 'fcm' | 'apns';

interface PushTokenInfo {
  token: string;
  type: PushTokenType;
  env?: 'production' | 'sandbox';
  platform?: string;
}

/** What the native plugin sends (get_push_token result and tokenRefresh events). */
interface NativePushToken {
  token?: string | null;
  type?: string;
  env?: string | null;
  platform?: string;
}

let pushToken: PushTokenInfo | null = null;
let deviceId: string | null = null;
let tokenRefreshUnlisten: (() => void) | null = null;

function toTokenInfo(raw: NativePushToken | null | undefined): PushTokenInfo | null {
  if (!raw || typeof raw.token !== 'string' || !raw.token) return null;
  const type: PushTokenType = raw.type === 'apns' ? 'apns' : 'fcm';
  const info: PushTokenInfo = { token: raw.token, type };
  if (type === 'apns') info.env = raw.env === 'sandbox' ? 'sandbox' : 'production';
  if (typeof raw.platform === 'string') info.platform = raw.platform;
  return info;
}

/** Test hook: forget the cached token, device id and listener. */
export function resetPushState(): void {
  stopTokenRefreshListener();
  pushToken = null;
  deviceId = null;
}

/** Generate or retrieve a persistent device ID. */
function getDeviceId(): string {
  if (deviceId) return deviceId;
  const stored = localStorage.getItem(DEVICE_ID_KEY);
  if (stored) {
    deviceId = stored;
    return stored;
  }
  const id = 'web-' + crypto.randomUUID();
  localStorage.setItem(DEVICE_ID_KEY, id);
  deviceId = id;
  return id;
}

/** Check if remote push notifications are supported on this platform. */
export function isRemotePushSupported(): boolean {
  return isTauriMobile();
}

/** Request notification permission via the FCM plugin (mobile only). */
export async function requestPermission(): Promise<boolean> {
  if (!isTauriMobile()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const granted = await invoke<boolean>('plugin:fcm|request_notification_permission');
    return granted;
  } catch {
    return false;
  }
}

/** Check if notification permission is granted (mobile only). */
export async function isPermissionGranted(): Promise<boolean> {
  if (!isTauriMobile()) return true; // Desktop/browser handle their own
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<boolean>('plugin:fcm|is_notification_permission_granted');
  } catch {
    return false;
  }
}

/**
 * Get the push token (mobile only). Returns null on other platforms.
 * Prefers get_push_token (token + type + env); falls back to the older
 * get_fcm_token for a native side that predates it.
 */
export async function getToken(): Promise<string | null> {
  if (!isTauriMobile()) return null;
  let invoke: typeof import('@tauri-apps/api/core').invoke;
  try {
    ({ invoke } = await import('@tauri-apps/api/core'));
  } catch {
    return null;
  }
  try {
    const info = toTokenInfo(await invoke<NativePushToken | null>('plugin:fcm|get_push_token'));
    if (info) pushToken = info;
    return info?.token ?? null;
  } catch {
    // Older native plugin without get_push_token.
  }
  try {
    const token = await invoke<string | null>('plugin:fcm|get_fcm_token');
    if (token) pushToken = { token, type: 'fcm' };
    return token;
  } catch {
    return null;
  }
}

/**
 * Register the push token with a specific daemon server.
 * Sends the token (FCM or APNs) via the register_push WebSocket protocol.
 */
export async function registerWithServer(serverId: string): Promise<boolean> {
  if (!pushToken) {
    await getToken();
  }
  if (!pushToken) return false;

  const conn = connectionManager.getConnection(serverId);
  if (!conn || !conn.isConnected()) return false;

  try {
    const payload: Record<string, unknown> = {
      deviceId: getDeviceId(),
      fcmToken: pushToken.token,
      tokenType: pushToken.type,
    };
    if (pushToken.env) payload.apnsEnv = pushToken.env;
    if (pushToken.platform) payload.platform = pushToken.platform;
    const response = await conn.sendRequest('register_push', payload);
    return response.success;
  } catch {
    return false;
  }
}

/** Unregister push token from a specific daemon server. */
export async function unregisterFromServer(serverId: string): Promise<boolean> {
  const conn = connectionManager.getConnection(serverId);
  if (!conn || !conn.isConnected()) return false;

  try {
    const response = await conn.sendRequest('unregister_push', {
      deviceId: getDeviceId(),
    });
    return response.success;
  } catch {
    return false;
  }
}

/**
 * Register push token with ALL connected servers.
 * Should be called after getting a token and whenever a new server connects.
 */
export async function registerWithAllServers(): Promise<void> {
  if (!pushToken) {
    await getToken();
  }
  if (!pushToken) return;

  const snapshots = connectionManager.getSnapshots();
  for (const snap of snapshots) {
    if (snap.state.status === 'connected') {
      await registerWithServer(snap.serverId);
    }
  }
}

/**
 * Listen for push token refresh events (mobile only).
 * When a token refreshes, re-register with all connected servers.
 * Mobile plugin events only arrive through addPluginListener, not the
 * global event bus.
 */
export async function startTokenRefreshListener(): Promise<void> {
  if (!isTauriMobile()) return;
  if (tokenRefreshUnlisten) return; // Already listening

  try {
    const { addPluginListener } = await import('@tauri-apps/api/core');
    const listener = await addPluginListener('fcm', 'tokenRefresh', (payload: NativePushToken) => {
      const info = toTokenInfo({
        ...payload,
        type: payload?.type ?? pushToken?.type,
        platform: payload?.platform ?? pushToken?.platform,
      });
      if (!info) return;
      pushToken = info;
      void registerWithAllServers();
    });
    tokenRefreshUnlisten = () => {
      void listener.unregister().catch(() => {});
    };
  } catch {
    // Plugin events not available
  }
}

/** Stop listening for token refresh events. */
export function stopTokenRefreshListener(): void {
  if (tokenRefreshUnlisten) {
    tokenRefreshUnlisten();
    tokenRefreshUnlisten = null;
  }
}

/**
 * Initialize push notifications.
 * Call this once on app startup (from Dashboard or App.tsx).
 * On mobile: requests permission, gets token, registers with servers, starts refresh listener.
 * On other platforms: no-op.
 */
export async function initPush(): Promise<void> {
  if (!isRemotePushSupported()) return;

  const granted = await requestPermission();
  if (!granted) {
    // Check again — requestPermission might have triggered the system dialog
    const actuallyGranted = await isPermissionGranted();
    if (!actuallyGranted) return;
  }

  await getToken();
  if (pushToken) {
    await registerWithAllServers();
    await startTokenRefreshListener();
  }
}

/** Get the current push token (if any). */
export function getCurrentToken(): string | null {
  return pushToken?.token ?? null;
}

/** Get the current device ID. */
export function getCurrentDeviceId(): string {
  return getDeviceId();
}
