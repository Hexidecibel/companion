/**
 * Plan-limit alerts for Codex logins, read from Codex's own rollout files.
 * There is no Claude counterpart on purpose: it would need the user's claude.ai
 * token, and Anthropic does not let other programs use that.
 */
import { NotificationStore } from '../../notification-store';
import { EscalationEvent } from '../../escalation';
import { readCodexRateLimits, windowLabel, type CodexRateWindow } from './usage';

/** A Codex login whose plan windows are watched (from the account profiles). */
export interface CodexUsageHome {
  id: string;
  label: string;
  home: string;
  isDefault?: boolean;
}

interface UsageWindow {
  utilization: number;
  resets_at: string;
}

const CHECK_MS = 3 * 60 * 1000; // 3 minutes

export class CodexUsageMonitor {
  private store: NotificationStore;
  private onThresholdCrossed: (event: EscalationEvent) => void;
  private interval: NodeJS.Timeout | null = null;
  // Track which thresholds we've already notified for, per window
  // Key: "codex:<id>:primary:75", value: resets_at string (reset tracking when window rolls over)
  private notified: Map<string, string> = new Map();

  private codexHomes: () => CodexUsageHome[];
  private codexResetSeen = new Map<string, number>();

  constructor(
    store: NotificationStore,
    onThresholdCrossed: (event: EscalationEvent) => void,
    /** The Codex logins to watch. */
    codexHomes: () => CodexUsageHome[]
  ) {
    this.store = store;
    this.onThresholdCrossed = onThresholdCrossed;
    this.codexHomes = codexHomes;
  }

  start(): void {
    if (this.interval) return;
    // Check immediately, then every 3 minutes
    this.check();
    this.interval = setInterval(() => this.check(), CHECK_MS);
    console.log('CodexUsageMonitor: Started polling every 3 minutes');
  }

  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  private async check(): Promise<void> {
    await this.checkCodex().catch((err) =>
      console.error(
        'CodexUsageMonitor: Codex check failed:',
        err instanceof Error ? err.message : err
      )
    );
  }

  /** Codex plan windows (5-hour / weekly) per Codex login. */
  async checkCodex(now = Date.now()): Promise<void> {
    const homes = this.codexHomes();
    if (!homes.length) return;
    const config = this.store.getEscalation();
    if (!config.events.usage_warning) return;
    const thresholds = config.usageThresholds || [50, 75, 90];
    for (const h of homes.slice(0, 8)) {
      const rl = await readCodexRateLimits(h.home, now);
      if (!rl) continue;
      const who = h.isDefault ? 'Codex' : `Codex (${h.label || h.id})`;
      // Codex's resets_at jitters by a few seconds between records: a reset
      // within 30 min of the one seen is the same window (no re-alert).
      const asWindow = (key: string, w: CodexRateWindow | null): UsageWindow | null => {
        if (!w) return null;
        const seen = this.codexResetSeen.get(key);
        const resetsAt =
          seen !== undefined && Math.abs(seen - w.resetsAt) < 1800 ? seen : w.resetsAt;
        this.codexResetSeen.set(key, resetsAt);
        return {
          utilization: w.usedPercent,
          resets_at: resetsAt ? new Date(resetsAt * 1000).toISOString() : '',
        };
      };
      if (rl.primary)
        this.checkWindow(
          `codex:${h.id}:primary`,
          `${who} ${windowLabel(rl.primary.windowMinutes)}`,
          asWindow(`codex:${h.id}:primary`, rl.primary),
          thresholds
        );
      if (rl.secondary)
        this.checkWindow(
          `codex:${h.id}:secondary`,
          `${who} ${windowLabel(rl.secondary.windowMinutes)}`,
          asWindow(`codex:${h.id}:secondary`, rl.secondary),
          thresholds
        );
    }
  }

  private checkWindow(
    key: string,
    label: string,
    window: UsageWindow | null | undefined,
    thresholds: number[]
  ): void {
    if (!window) return;

    for (const threshold of thresholds) {
      const notifKey = `${key}:${threshold}`;
      const existingResetAt = this.notified.get(notifKey);

      // If the reset time changed, the window rolled over — clear tracking
      if (existingResetAt && existingResetAt !== window.resets_at) {
        this.notified.delete(notifKey);
      }

      // Check if utilization crosses this threshold and we haven't notified yet
      if (window.utilization >= threshold && !this.notified.has(notifKey)) {
        this.notified.set(notifKey, window.resets_at);
        this.onThresholdCrossed({
          eventType: 'usage_warning',
          sessionId: 'usage',
          sessionName: 'Usage',
          content: `${label} utilization reached ${Math.round(window.utilization)}% (threshold: ${threshold}%)`,
        });
      }
    }
  }
}
