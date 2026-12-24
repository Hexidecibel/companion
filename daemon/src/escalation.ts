import { v4 as uuidv4 } from 'uuid';
import { NotificationEventType, PendingEvent, SessionBell } from './types';
import { NotificationStore } from './notification-store';
import { PushNotificationService } from './push';

export interface EscalationEvent {
  eventType: NotificationEventType;
  sessionId: string;
  sessionName: string;
  content: string;
  /**
   * Identity of this "needs you" episode (pending prompt signature, last
   * message id, ...). The same key in the same session is notified once,
   * until the session works again or the user interacts. Default: type + content.
   */
  episodeKey?: string;
  /** Other keys this very episode may have been notified under. */
  sameAs?: string[];
  /**
   * The prompt expires within minutes: push without the grace delay and past
   * the rate limit. Bell, mute, quiet hours and "being viewed" still apply.
   */
  immediate?: boolean;
}

export interface EscalationResult {
  shouldBroadcast: boolean;
  pendingEvent?: PendingEvent;
}

/** Events not tied to one tmux session: auto arming does not apply (only off / quiet hours). */
const SESSIONLESS_EVENTS: ReadonlySet<NotificationEventType> = new Set<NotificationEventType>([
  'work_group_ready',
  'usage_warning',
]);

export class EscalationService {
  private pendingEvents: Map<string, PendingEvent> = new Map();
  private timers: Map<string, NodeJS.Timeout> = new Map();
  /** Last time a push was scheduled per session (the rate-limit backstop). */
  private lastPushPerSession: Map<string, number> = new Map();
  /** Last time a push really went out per session: a new prompt waits for that window to end. */
  private lastFiredPerSession: Map<string, number> = new Map();
  /** Episode keys of the prompt a scheduled push is for (by pending id). */
  private promptKeys: Map<string, Set<string>> = new Map();
  /** Pushes that wait for their session's rate-limit window (by pending id). */
  private held: Set<string> = new Set();
  /** Is the prompt with one of these keys still up? Asked before a held push goes out. */
  private stillOpen: (sessionId: string, keys: ReadonlySet<string>) => Promise<boolean> =
    async () => true;
  /** Episodes already notified per session; cleared when the session works again / the user acts. */
  private episodes: Map<string, Set<string>> = new Map();
  private store: NotificationStore;
  private push: PushNotificationService;
  /** True while some client is looking at the session (client_presence). */
  private viewedCheck: (sessionId: string) => boolean = () => false;

  // Auto-expire pending events after 1 hour
  private cleanupInterval: NodeJS.Timeout;
  private readonly EXPIRE_MS = 60 * 60 * 1000;

  constructor(store: NotificationStore, push: PushNotificationService) {
    this.store = store;
    this.push = push;
    this.cleanupInterval = setInterval(() => this.cleanup(), 5 * 60 * 1000);
  }

  /** Who is looking at what: no push for a session someone has on screen. */
  setViewedCheck(check: (sessionId: string) => boolean): void {
    this.viewedCheck = check;
  }

  setStillOpenCheck(
    check: (sessionId: string, keys: ReadonlySet<string>) => Promise<boolean>
  ): void {
    this.stillOpen = check;
  }

  private isViewed(sessionId: string): boolean {
    try {
      return this.viewedCheck(sessionId);
    } catch {
      return false;
    }
  }

  /**
   * Handle a notification event. Order: type toggle and mute (nothing at all),
   * episode dedupe (once per episode), then the in-app tier (always, returned
   * as shouldBroadcast + browser history), then the push gate: only events
   * that can push (a finished turn only with pushOnDone), the session bell
   * (on, or auto and armed; never while a client is viewing it), the rate-limit
   * backstop, then a push after the grace delay. A new prompt (needs_input) is
   * not dropped by the rate limit but held until its window ends: one push per
   * window, for the prompt that is up then.
   */
  handleEvent(event: EscalationEvent): EscalationResult {
    const config = this.store.getEscalation();

    // Check: event type enabled?
    if (!config.events[event.eventType]) {
      return { shouldBroadcast: false };
    }

    // Check: session muted?
    if (this.store.isSessionMuted(event.sessionId)) {
      return { shouldBroadcast: false };
    }

    // Once per episode.
    const key = `${event.eventType}|${event.episodeKey ?? event.content.substring(0, 200)}`;
    let seen = this.episodes.get(event.sessionId);
    if (seen?.has(key)) return { shouldBroadcast: false };
    if (seen && event.sameAs?.some((k) => seen!.has(`${event.eventType}|${k}`))) {
      seen.add(key);
      if (event.episodeKey) this.openPromptOf(event.sessionId)?.keys.add(event.episodeKey);
      return { shouldBroadcast: false };
    }
    if (!seen) {
      seen = new Set();
      this.episodes.set(event.sessionId, seen);
    }
    seen.add(key);

    // Tier 1 (immediate, never rate limited): clients show it in-app / as a browser notification.
    const preview = event.content.substring(0, 200);
    this.store.addHistoryEntry({
      eventType: event.eventType,
      sessionId: event.sessionId,
      sessionName: event.sessionName,
      preview,
      tier: 'browser',
      acknowledged: false,
    });

    // Another prompt took the place of the one a push was still scheduled for.
    const isPrompt = event.eventType === 'needs_input';
    if (isPrompt) {
      const before = this.openPromptOf(event.sessionId);
      if (before) this.dropPending(before.id);
    }

    const reason = this.pushBlockedReason(event, config);
    if (reason) {
      console.log(
        `Escalation: ${event.eventType} for "${event.sessionName}" — in-app only (${reason})`
      );
      return { shouldBroadcast: true };
    }
    this.lastPushPerSession.set(event.sessionId, Date.now());

    // Create pending event and schedule push timer
    const pendingId = uuidv4();
    const now = Date.now();
    const graceMs = event.immediate ? 0 : config.pushDelaySeconds * 1000;
    const fired = this.lastFiredPerSession.get(event.sessionId);
    const windowMs =
      isPrompt && !event.immediate && fired !== undefined
        ? fired + config.rateLimitSeconds * 1000 - now
        : 0;
    const held = windowMs > graceMs;
    const delayMs = held ? windowMs : graceMs;
    const pushScheduledAt = now + delayMs;

    const pendingEvent: PendingEvent = {
      id: pendingId,
      sessionId: event.sessionId,
      sessionName: event.sessionName,
      eventType: event.eventType,
      preview,
      createdAt: now,
      pushScheduledAt,
      pushSent: false,
    };

    this.pendingEvents.set(pendingId, pendingEvent);
    if (isPrompt) {
      this.promptKeys.set(pendingId, new Set(event.episodeKey ? [event.episodeKey] : []));
    }

    // Schedule push escalation timer
    if (delayMs === 0) {
      // Immediate push
      this.firePush(pendingId, event.immediate);
    } else {
      const timer = setTimeout(() => {
        if (held) void this.fireHeldPush(pendingId);
        else this.firePush(pendingId);
      }, delayMs);
      this.timers.set(pendingId, timer);
      if (held) this.held.add(pendingId);
    }

    console.log(
      `Escalation: Event ${event.eventType} for session "${event.sessionName}" — push scheduled in ${Math.ceil(delayMs / 1000)}s${held ? ' (rate limit)' : ''}`
    );

    return { shouldBroadcast: true, pendingEvent };
  }

  /** Why this event stays in-app (no push), or null when it may push. */
  private pushBlockedReason(
    event: EscalationEvent,
    config: ReturnType<NotificationStore['getEscalation']>
  ): string | null {
    if (event.eventType === 'waiting_for_input' && !config.pushOnDone) return 'turn done';
    if (!SESSIONLESS_EVENTS.has(event.eventType)) {
      if (this.isViewed(event.sessionId)) return 'being viewed';
      const bell = this.store.getSessionBell(event.sessionId);
      if (bell.mode === 'auto' && !(bell.armedUntil && bell.armedUntil > Date.now())) {
        return 'bell auto, not armed';
      }
    }
    // A prompt is held instead (handleEvent).
    if (config.rateLimitSeconds > 0 && !event.immediate && event.eventType !== 'needs_input') {
      const last = this.lastPushPerSession.get(event.sessionId);
      if (last && Date.now() - last < config.rateLimitSeconds * 1000) {
        return `rate limit ${config.rateLimitSeconds}s`;
      }
    }
    return null;
  }

  /**
   * The user typed into / answered the session (send_input, send_choice, ...):
   * arms its auto bell for the auto window and ends the current episode.
   * Returns the session's bell after arming.
   */
  noteUserInteraction(sessionId: string): SessionBell {
    const minutes = this.store.getEscalation().bellAutoWindowMinutes || 120;
    const bell = this.store.armSessionBell(sessionId, Date.now() + minutes * 60_000);
    this.acknowledgeSession(sessionId);
    return bell;
  }

  /**
   * Acknowledge a session — cancels any pending push timers for that session.
   * Called when user views session, sends input, or session stops waiting.
   */
  acknowledgeSession(sessionId: string): void {
    // The wait is over: the next one is a new episode.
    this.episodes.delete(sessionId);
    const cancelled = this.cancelPushes(sessionId);
    if (cancelled > 0) {
      console.log(
        `Escalation: Acknowledged session "${sessionId}" — cancelled ${cancelled} pending push(es)`
      );
    }
  }

  /**
   * Cancel the session's scheduled pushes but keep the episode (someone is
   * looking at it now; the same prompt does not notify again). Returns how
   * many were cancelled.
   */
  cancelPushes(sessionId: string): number {
    const now = Date.now();
    let cancelled = 0;
    for (const [pendingId, event] of this.pendingEvents) {
      if (event.sessionId === sessionId && !event.pushSent && !event.acknowledgedAt) {
        event.acknowledgedAt = now;
        this.dropPending(pendingId);
        cancelled++;
      }
    }
    return cancelled;
  }

  /**
   * Get all pending (unacknowledged, unsent) events.
   */
  getPendingEvents(): PendingEvent[] {
    return Array.from(this.pendingEvents.values()).filter((e) => !e.pushSent && !e.acknowledgedAt);
  }

  /** The session's prompt whose push is still to come. */
  private openPromptOf(sessionId: string): { id: string; keys: Set<string> } | null {
    for (const [id, keys] of this.promptKeys) {
      const e = this.pendingEvents.get(id);
      if (e?.sessionId === sessionId && !e.pushSent && !e.acknowledgedAt) return { id, keys };
    }
    return null;
  }

  private dropPending(pendingId: string): void {
    clearTimeout(this.timers.get(pendingId));
    this.timers.delete(pendingId);
    this.pendingEvents.delete(pendingId);
    this.promptKeys.delete(pendingId);
    this.held.delete(pendingId);
  }

  /**
   * The end of the rate-limit window: up to a minute after the prompt came, so
   * look whether it is still there. If that cannot be told, push.
   */
  private async fireHeldPush(pendingId: string): Promise<void> {
    const event = this.pendingEvents.get(pendingId);
    if (!event || event.acknowledgedAt || event.pushSent) return;
    let open = !this.store.isSessionMuted(event.sessionId);
    if (open) {
      try {
        open = await this.stillOpen(event.sessionId, this.promptKeys.get(pendingId) ?? new Set());
      } catch (err) {
        console.error(`Escalation: could not check the prompt of "${event.sessionName}":`, err);
      }
    }
    // Answered or replaced while that ran: firePush finds it acknowledged or gone.
    if (open) {
      this.held.delete(pendingId);
      return this.firePush(pendingId);
    }
    this.dropPending(pendingId);
    console.log(
      `Escalation: Push dropped for "${event.sessionName}" — the prompt is gone or muted`
    );
  }

  /**
   * Fire push notification for a pending event (Tier 2 escalation).
   * Consolidates all pending events into a single summary notification.
   */
  private firePush(pendingId: string, alone = false): void {
    const event = this.pendingEvents.get(pendingId);
    if (!event) return;

    // Already acknowledged or sent?
    if (event.acknowledgedAt || event.pushSent) {
      this.timers.delete(pendingId);
      return;
    }

    // Check quiet hours
    const config = this.store.getEscalation();
    if (
      config.quietHours.enabled &&
      this.isInQuietHours(config.quietHours.start, config.quietHours.end)
    ) {
      console.log(`Escalation: Push suppressed for "${event.sessionName}" — quiet hours`);
      event.pushSent = true;
      this.dropPending(pendingId);
      return;
    }

    // Collect ALL pending (unacknowledged, unsent) events for consolidation
    const allPending: PendingEvent[] = [];
    for (const [id, pe] of this.pendingEvents) {
      // An urgent push keeps its own text and leaves the others their grace delay.
      if (alone && id !== pendingId) continue;
      // Waits for its own session's window, and is looked at before it goes out.
      if (this.held.has(id)) continue;
      if (!pe.pushSent && !pe.acknowledgedAt) {
        if (!SESSIONLESS_EVENTS.has(pe.eventType) && this.isViewed(pe.sessionId)) {
          // Opened during the grace delay: seen, no push.
          this.cancelPushes(pe.sessionId);
          console.log(`Escalation: Push dropped for "${pe.sessionName}" — being viewed`);
          continue;
        }
        allPending.push(pe);
        pe.pushSent = true;
        this.lastFiredPerSession.set(pe.sessionId, Date.now());
        this.dropPending(id);
      }
    }

    if (allPending.length === 0) return;

    // Build consolidated notification
    const uniqueSessions = new Set(allPending.map((e) => e.sessionName));
    const waitingCount = allPending.filter(
      (e) =>
        e.eventType === 'needs_input' ||
        e.eventType === 'waiting_for_input' ||
        e.eventType === 'worker_waiting'
    ).length;
    const errorCount = allPending.filter(
      (e) => e.eventType === 'error_detected' || e.eventType === 'worker_error'
    ).length;

    let title: string;
    let body: string;

    if (allPending.length === 1) {
      // Single event — use specific message
      const e = allPending[0];
      title = this.push.getTitleForEvent(e.eventType);
      body = `${e.sessionName}: ${e.preview}`;
    } else {
      // Multiple events — consolidated summary
      const parts: string[] = [];
      if (waitingCount > 0) parts.push(`${waitingCount} waiting`);
      if (errorCount > 0) parts.push(`${errorCount} error${errorCount > 1 ? 's' : ''}`);
      const otherCount = allPending.length - waitingCount - errorCount;
      if (otherCount > 0) parts.push(`${otherCount} other`);

      title = `${uniqueSessions.size} session${uniqueSessions.size > 1 ? 's' : ''} need attention`;
      body = parts.join(', ') + ' — ' + Array.from(uniqueSessions).slice(0, 3).join(', ');
      if (uniqueSessions.size > 3) body += ` +${uniqueSessions.size - 3} more`;
    }

    const target =
      allPending.length === 1
        ? { sessionId: allPending[0].sessionId, sessionName: allPending[0].sessionName }
        : {};
    void Promise.resolve(this.push.sendConsolidatedNotification(title, body, target))
      .then((result) => {
        if (!result || result.sent === 0) {
          console.warn(
            `Escalation: Push NOT delivered (${result?.failed ?? 0} device(s) failed) — ` +
              `${allPending.length} event(s) across ${uniqueSessions.size} session(s)`
          );
          return;
        }
        // History records only pushes a device actually accepted.
        for (const e of allPending) {
          this.store.addHistoryEntry({
            eventType: e.eventType,
            sessionId: e.sessionId,
            sessionName: e.sessionName,
            preview: e.preview,
            tier: 'push',
            acknowledged: false,
          });
        }
        console.log(
          `Escalation: Push delivered to ${result.sent} device(s) — ${allPending.length} event(s) across ${uniqueSessions.size} session(s)`
        );
      })
      .catch((err) => console.error('Escalation: push send threw:', err));
  }

  private isInQuietHours(start: string, end: string): boolean {
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    const [startH, startM] = start.split(':').map(Number);
    const [endH, endM] = end.split(':').map(Number);
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;

    // Handle overnight quiet hours (e.g., 22:00 - 08:00)
    if (startMinutes > endMinutes) {
      return currentMinutes >= startMinutes || currentMinutes < endMinutes;
    } else {
      return currentMinutes >= startMinutes && currentMinutes < endMinutes;
    }
  }

  /**
   * Auto-expire old pending events.
   */
  private cleanup(): void {
    const now = Date.now();
    let cleaned = 0;

    for (const [pendingId, event] of this.pendingEvents) {
      if (now - event.createdAt > this.EXPIRE_MS) {
        this.dropPending(pendingId);
        cleaned++;
      }
    }

    if (cleaned > 0) {
      console.log(`Escalation: Cleaned up ${cleaned} expired pending event(s)`);
    }
  }

  /**
   * Destroy the service (clear timers).
   */
  destroy(): void {
    clearInterval(this.cleanupInterval);
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.pendingEvents.clear();
    this.promptKeys.clear();
    this.held.clear();
  }
}
