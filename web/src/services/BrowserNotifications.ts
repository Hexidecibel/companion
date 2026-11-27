import { eventBus } from '../utils/eventBus';
import { BROWSER_NOTIFICATIONS_KEY } from './storageKeys';

const STORAGE_KEY = BROWSER_NOTIFICATIONS_KEY;

interface BrowserNotifPrefs {
  enabled: boolean;
  needs_input: boolean;
  waiting_for_input: boolean;
  error_detected: boolean;
  session_completed: boolean;
  worker_waiting: boolean;
  worker_error: boolean;
  work_group_ready: boolean;
  usage_warning: boolean;
}

const DEFAULT_PREFS: BrowserNotifPrefs = {
  enabled: true,
  needs_input: true,
  waiting_for_input: true,
  error_detected: true,
  session_completed: true,
  worker_waiting: true,
  worker_error: true,
  work_group_ready: true,
  usage_warning: true,
};

import { isTauri } from '../utils/platform';

class BrowserNotificationService {
  private permission: NotificationPermission = 'default';

  constructor() {
    if (isTauri()) {
      // Tauri notifications are always available once permission granted
      this.permission = 'default';
      this.initTauriPermission();
    } else if ('Notification' in window) {
      this.permission = Notification.permission;
    }
  }

  private async initTauriPermission() {
    try {
      const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification');
      const granted = await isPermissionGranted();
      if (granted) {
        this.permission = 'granted';
      } else {
        const result = await requestPermission();
        this.permission = result === 'granted' ? 'granted' : 'denied';
      }
    } catch {
      // Plugin not available — fall through to browser API
    }
  }

  isSupported(): boolean {
    if (isTauri()) return true;
    return 'Notification' in window;
  }

  getPermission(): NotificationPermission {
    return this.permission;
  }

  async requestPermission(): Promise<NotificationPermission> {
    if (isTauri()) {
      try {
        const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification');
        const granted = await isPermissionGranted();
        if (granted) {
          this.permission = 'granted';
          return 'granted';
        }
        const result = await requestPermission();
        this.permission = result === 'granted' ? 'granted' : 'denied';
        return this.permission;
      } catch {
        return 'denied';
      }
    }
    if (!this.isSupported()) return 'denied';
    this.permission = await Notification.requestPermission();
    return this.permission;
  }

  show(title: string, options?: { body?: string; tag?: string; force?: boolean }): void {
    if (this.permission !== 'granted') return;
    // Don't show if window is focused (unless forced)
    if (!options?.force && document.hasFocus()) {
      // Emit in-app notification event so sidebar/dashboard can show inline indicator
      eventBus.emit('companion-in-app-notification', { title, body: options?.body, tag: options?.tag });
      return;
    }

    const prefs = this.getPrefs();
    if (!prefs.enabled) return;

    if (isTauri()) {
      this.showTauriNotification(title, options?.body);
      return;
    }

    if (!('Notification' in window)) return;

    const notification = new Notification(title, {
      body: options?.body,
      tag: options?.tag || 'companion-notification',
      icon: '/favicon.ico',
    });

    // Auto-close after 10 seconds
    setTimeout(() => notification.close(), 10_000);

    // Click focuses the tab
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  }

  private async showTauriNotification(title: string, body?: string) {
    try {
      const { sendNotification } = await import('@tauri-apps/plugin-notification');
      sendNotification({ title, body: body || '' });
    } catch {
      // Fallback silently
    }
  }

  getPrefs(): BrowserNotifPrefs {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) return { ...DEFAULT_PREFS, ...JSON.parse(stored) };
    } catch {
      // ignore
    }
    return DEFAULT_PREFS;
  }

  setPrefs(prefs: Partial<BrowserNotifPrefs>): BrowserNotifPrefs {
    const current = this.getPrefs();
    const updated = { ...current, ...prefs };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    return updated;
  }

  isEventEnabled(eventType: string): boolean {
    const prefs = this.getPrefs();
    if (!prefs.enabled) return false;
    switch (eventType) {
      case 'needs_input': return prefs.needs_input !== false;
      case 'waiting_for_input': return prefs.waiting_for_input;
      case 'error_detected': return prefs.error_detected;
      case 'session_completed': return prefs.session_completed;
      case 'worker_waiting': return prefs.worker_waiting;
      case 'worker_error': return prefs.worker_error;
      case 'work_group_ready': return prefs.work_group_ready;
      default: return true;
    }
  }
}

export const browserNotifications = new BrowserNotificationService();
export type { BrowserNotifPrefs };
