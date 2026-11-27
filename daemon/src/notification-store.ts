import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { v4 as uuidv4 } from 'uuid';
import {
  RegisteredDevice,
  EscalationConfig,
  DEFAULT_ESCALATION_CONFIG,
  NotificationHistoryEntry,
  PersistedNotificationState,
} from './types';
import { atomicWriteFileSync } from './utils';

/** Version of notification-state.json this code writes (see load() migrations). */
const NOTIFICATION_SCHEMA_VERSION = 2;
const DEFAULT_DIR = path.join(os.homedir(), '.companion');

const MAX_HISTORY = 500;
const SAVE_DEBOUNCE_MS = 2000;

export class NotificationStore {
  private escalation: EscalationConfig = { ...DEFAULT_ESCALATION_CONFIG };
  private devices: Map<string, RegisteredDevice> = new Map();
  private mutedSessions: Set<string> = new Set();
  private history: NotificationHistoryEntry[] = [];

  private saveTimer: NodeJS.Timeout | null = null;
  private historySaveTimer: NodeJS.Timeout | null = null;

  private readonly dir: string;
  private readonly stateFile: string;
  private readonly historyFile: string;

  /** dir: where state + history live (default ~/.companion; tests pass a temp dir). */
  constructor(dir: string = DEFAULT_DIR) {
    this.dir = dir;
    this.stateFile = path.join(dir, 'notification-state.json');
    this.historyFile = path.join(dir, 'notification-history.json');
    this.ensureDir();
    this.load();
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dir)) {
      fs.mkdirSync(this.dir, { recursive: true });
    }
  }

  /**
   * One device per push token: the phone re-registers under a new deviceId
   * after a reinstall / storage wipe, and every copy would get the push.
   * Keeps the newest registration of each token. True when anything was dropped.
   */
  private collapseDuplicateTokens(): boolean {
    const newest = new Map<string, RegisteredDevice>();
    for (const d of this.devices.values()) {
      const cur = newest.get(d.token);
      if (!cur || (d.registeredAt || 0) >= (cur.registeredAt || 0)) newest.set(d.token, d);
    }
    if (newest.size === this.devices.size) return false;
    const keep = new Set(Array.from(newest.values()).map((d) => d.deviceId));
    for (const id of Array.from(this.devices.keys())) {
      if (!keep.has(id)) this.devices.delete(id);
    }
    return true;
  }

  private load(): void {
    // Load state
    try {
      if (fs.existsSync(this.stateFile)) {
        const content = fs.readFileSync(this.stateFile, 'utf-8');
        const raw = JSON.parse(content);

        // Migration: detect old format (has `rules` array)
        if (raw.rules && Array.isArray(raw.rules)) {
          console.log('NotificationStore: Migrating from old rules-based format');
          // Preserve devices and mutedSessions, create default escalation config
          for (const device of raw.devices || []) {
            this.devices.set(device.deviceId, device);
          }
          for (const sessionId of raw.mutedSessions || []) {
            this.mutedSessions.add(sessionId);
          }
          this.escalation = { ...DEFAULT_ESCALATION_CONFIG };
          // Save in new format immediately
          this.saveState();
        } else {
          // New format
          const state: PersistedNotificationState = raw;
          this.escalation = {
            ...DEFAULT_ESCALATION_CONFIG,
            ...state.escalation,
            events: { ...DEFAULT_ESCALATION_CONFIG.events, ...state.escalation?.events },
          };
          for (const device of state.devices || []) {
            this.devices.set(device.deviceId, device);
          }
          for (const sessionId of state.mutedSessions || []) {
            this.mutedSessions.add(sessionId);
          }
          let dirty = false;
          if (this.collapseDuplicateTokens()) {
            console.log('NotificationStore: Collapsed devices sharing one push token');
            dirty = true;
          }
          if ((state.schemaVersion ?? 1) < 2) {
            // v2: push only when a session needs you, after a grace delay; the
            // rate limit is a short backstop (it no longer gates in-app).
            if (this.escalation.pushDelaySeconds === 0) this.escalation.pushDelaySeconds = 45;
            if (this.escalation.rateLimitSeconds > 60) this.escalation.rateLimitSeconds = 60;
            console.log('NotificationStore: Migrated escalation timings (schema v2)');
            dirty = true;
          }
          if (dirty) this.saveState();
        }

        console.log(
          `NotificationStore: Loaded ${this.devices.size} devices, ${this.mutedSessions.size} muted sessions`
        );
      } else {
        console.log('NotificationStore: First startup, using default escalation config');
      }
    } catch (err) {
      console.error('NotificationStore: Failed to load state:', err);
    }

    // Load history
    try {
      if (fs.existsSync(this.historyFile)) {
        const content = fs.readFileSync(this.historyFile, 'utf-8');
        const rawHistory = JSON.parse(content) as unknown[];
        // Migration: old entries may have ruleName/ruleId/devicesSent/devicesSkipped
        // Convert them to the new format
        this.history = (rawHistory as Record<string, unknown>[]).map((entry) => {
          if ('tier' in entry) {
            return entry as unknown as NotificationHistoryEntry;
          }
          // Migrate old entry
          return {
            id: (entry.id as string) || uuidv4(),
            timestamp: (entry.timestamp as number) || Date.now(),
            eventType:
              (entry.eventType as NotificationHistoryEntry['eventType']) || 'waiting_for_input',
            sessionId: entry.sessionId as string | undefined,
            sessionName: entry.sessionName as string | undefined,
            preview: (entry.preview as string) || '',
            tier: 'push' as const,
            acknowledged: false,
          };
        });
        console.log(`NotificationStore: Loaded ${this.history.length} history entries`);
      }
    } catch (err) {
      console.error('NotificationStore: Failed to load history:', err);
      this.history = [];
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveState();
    }, SAVE_DEBOUNCE_MS);
  }

  private scheduleHistorySave(): void {
    if (this.historySaveTimer) return;
    this.historySaveTimer = setTimeout(() => {
      this.historySaveTimer = null;
      this.saveHistory();
    }, SAVE_DEBOUNCE_MS);
  }

  private saveState(): void {
    try {
      const state: PersistedNotificationState = {
        schemaVersion: NOTIFICATION_SCHEMA_VERSION,
        escalation: this.escalation,
        devices: Array.from(this.devices.values()),
        mutedSessions: Array.from(this.mutedSessions),
      };
      atomicWriteFileSync(this.stateFile, JSON.stringify(state, null, 2));
    } catch (err) {
      console.error('NotificationStore: Failed to save state:', err);
    }
  }

  private saveHistory(): void {
    try {
      atomicWriteFileSync(this.historyFile, JSON.stringify(this.history, null, 2));
    } catch (err) {
      console.error('NotificationStore: Failed to save history:', err);
    }
  }

  // Escalation config methods

  getEscalation(): EscalationConfig {
    return { ...this.escalation };
  }

  setEscalation(config: Partial<EscalationConfig>): EscalationConfig {
    if (config.events !== undefined) {
      this.escalation.events = { ...this.escalation.events, ...config.events };
    }
    if (config.pushDelaySeconds !== undefined) {
      this.escalation.pushDelaySeconds = config.pushDelaySeconds;
    }
    if (config.rateLimitSeconds !== undefined) {
      this.escalation.rateLimitSeconds = config.rateLimitSeconds;
    }
    if (config.quietHours !== undefined) {
      this.escalation.quietHours = { ...this.escalation.quietHours, ...config.quietHours };
    }
    if (config.usageThresholds !== undefined) {
      this.escalation.usageThresholds = config.usageThresholds;
    }
    if (config.pushOnDone !== undefined) {
      this.escalation.pushOnDone = config.pushOnDone;
    }
    this.scheduleSave();
    return this.getEscalation();
  }

  // Device methods

  getDevices(): RegisteredDevice[] {
    return Array.from(this.devices.values());
  }

  getDevice(deviceId: string): RegisteredDevice | undefined {
    return this.devices.get(deviceId);
  }

  setDevice(device: RegisteredDevice): void {
    // Same token under another deviceId = the same phone re-registered: replace it.
    for (const [id, d] of this.devices) {
      if (d.token === device.token && id !== device.deviceId) this.devices.delete(id);
    }
    this.devices.set(device.deviceId, device);
    this.scheduleSave();
  }

  removeDevice(deviceId: string): boolean {
    const existed = this.devices.delete(deviceId);
    if (existed) this.scheduleSave();
    return existed;
  }

  updateDeviceLastSeen(deviceId: string): void {
    const device = this.devices.get(deviceId);
    if (device) {
      device.lastSeen = Date.now();
      // Don't schedule save for lastSeen updates (too frequent)
    }
  }

  getDeviceCount(): number {
    return this.devices.size;
  }

  // Muted session methods

  getMutedSessions(): string[] {
    return Array.from(this.mutedSessions);
  }

  isSessionMuted(sessionId: string): boolean {
    return this.mutedSessions.has(sessionId);
  }

  setSessionMuted(sessionId: string, muted: boolean): void {
    if (muted) {
      this.mutedSessions.add(sessionId);
    } else {
      this.mutedSessions.delete(sessionId);
    }
    this.scheduleSave();
  }

  // History methods

  getHistory(limit?: number): { entries: NotificationHistoryEntry[]; total: number } {
    const total = this.history.length;
    const entries = limit ? this.history.slice(-limit).reverse() : [...this.history].reverse();
    return { entries, total };
  }

  getHistorySince(since: number): { entries: NotificationHistoryEntry[]; total: number } {
    const entries = this.history.filter((e) => e.timestamp >= since);
    return { entries, total: entries.length };
  }

  addHistoryEntry(
    entry: Omit<NotificationHistoryEntry, 'id' | 'timestamp'>
  ): NotificationHistoryEntry {
    const full: NotificationHistoryEntry = {
      ...entry,
      id: uuidv4(),
      timestamp: Date.now(),
    };
    this.history.push(full);
    if (this.history.length > MAX_HISTORY) {
      this.history = this.history.slice(-MAX_HISTORY);
    }
    this.scheduleHistorySave();
    return full;
  }

  clearHistory(): void {
    this.history = [];
    this.scheduleHistorySave();
  }

  // Flush pending saves (for shutdown)
  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.saveState();
    }
    if (this.historySaveTimer) {
      clearTimeout(this.historySaveTimer);
      this.historySaveTimer = null;
      this.saveHistory();
    }
  }
}
