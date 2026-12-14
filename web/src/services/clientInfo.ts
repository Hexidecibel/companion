import type { ClientInfo } from '../types/connection';
import { nativePlatform } from '../utils/platform';
import { deviceLabel } from './heraldDevice';

/**
 * Who this client is, for the daemon's connection log (authenticate
 * payload.clientInfo). Best effort: never throws.
 */
export function clientInfo(): ClientInfo {
  const info: ClientInfo = {};
  try {
    info.platform = nativePlatform();
  } catch {
    // ignore
  }
  try {
    if (typeof __APP_VERSION__ === 'string' && __APP_VERSION__) info.appVersion = __APP_VERSION__;
  } catch {
    // not defined outside vite
  }
  try {
    const label = deviceLabel();
    if (label) info.deviceLabel = label;
  } catch {
    // ignore
  }
  return info;
}
