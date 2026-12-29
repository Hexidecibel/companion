/**
 * Keeps the chat in step with the boxes on a Claude pane (AskUserQuestion,
 * permission boxes, auto mode's confirmation).
 *
 * Claude Code writes nothing to the transcript while a question is up: not
 * when it appears, not when the user checks a box or moves to the next
 * question in the terminal, not on the review screen. Without a capture the
 * chat learns of it only on its own 30 s poll. So:
 *
 *  - probe(session): after a transcript write (the turn that may end in a
 *    question), capture the pane every 2 s over the next 30 s
 *    (PROBE_SCHEDULE_MS, restarted by every write), then every 5 s while the
 *    session still works, at most PROBE_WORKING_MAX_MS.
 *  - once a box is seen (or watch() after an answer), capture every
 *    LIVE_INTERVAL_MS while it stays up, at most LIVE_MAX_MS. When it goes
 *    away the probe starts over: another question often follows.
 *  - every change of what the card shows (question, tab, checks, typed
 *    Other text, review) and the box going away emits one update.
 *
 * One capture in flight per session; captures are bounded by the injector's
 * tmux timeout. Timers are unref'd and all cleared by stopAll().
 */
import { boxSignature } from './pending-prompt';
import type { TerminalChoicePrompt } from './types';

export interface LiveChoiceWatchDeps {
  /** ANSI capture of the pane, or null when it cannot be read. */
  capture(session: string): Promise<string | null>;
  /**
   * Feed the capture to the watcher's caches; returns the box on it (or null).
   * Undefined: a box is there but is being looked at again (unreadable-recheck.ts),
   * which counts like a capture that failed.
   */
  note(session: string, pane: string): TerminalChoicePrompt | null | undefined;
  /** Tell clients to refetch the session (conversation-update). */
  emitUpdate(session: string): void;
  /**
   * A box newly appeared (not a question seen right after the user answered the
   * one before it; any other box is announced each time): the session now needs the user (notifications). Escalation dedupes repeats.
   */
  onAppeared?(session: string, box: TerminalChoicePrompt): void;
  /** The session's turn is still running: a box may yet come. */
  isWorking?(session: string): boolean;
  now?: () => number;
}

/** Delays from the last transcript write at which a probe captures. */
export const PROBE_SCHEDULE_MS = [1500, ...Array.from({ length: 14 }, (_, i) => 3000 + i * 2000)];
/** After the schedule, while the session works (a long think writes nothing). */
export const PROBE_WORKING_INTERVAL_MS = 5000;
export const PROBE_WORKING_MAX_MS = 10 * 60 * 1000;
export const LIVE_INTERVAL_MS = 1000;
export const LIVE_MAX_MS = 30 * 60 * 1000;
/** After an answer: first look this soon. */
export const AFTER_ANSWER_DELAY_MS = 400;

interface Entry {
  timer: NodeJS.Timeout | null;
  inFlight: boolean;
  live: boolean;
  liveSince: number;
  probeStart: number;
  probeStep: number;
  lastSig: string | null;
  /** The box last announced, unless it was a question (boxKey). */
  lastKey: string | null;
  /** Emit on the next tick whatever it sees (an answer was just sent). */
  force: boolean;
}

/** What the chat card shows: a change means clients must refetch. Cursor moves do not count. */
export function liveChoiceStateSig(c: TerminalChoicePrompt): string {
  const a = c.auq;
  return JSON.stringify([
    c.header || '',
    c.question,
    c.options.map((o) => [o.label, o.description || '', !!o.selected]),
    a?.screen,
    a?.activeTab,
    a?.tabs?.map((t) => [t.label, t.answered]),
    a?.other?.text ?? null,
    !!a?.other?.checked,
    a?.review ?? null,
    !!a?.incomplete,
    // Not the seconds: they tick.
    c.autoMode ? [c.autoMode.kind, c.autoMode.command, !!c.autoMode.countdown] : null,
    c.identity ?? null,
    c.appearance?.id ?? null,
  ]);
}

/**
 * Which box it is, whatever its countdown does; null for a question: the next
 * one in the same picker is no news.
 */
function boxKey(c: TerminalChoicePrompt | null): string | null {
  return c && (c.autoMode || !c.auq || c.auq.unreadable)
    ? (c.appearance?.episode ?? boxSignature(c))
    : null;
}

/** Another box than the one announced. */
const isOther = (key: string | null, last: string | null): boolean => key !== null && key !== last;

export class LiveChoiceWatch {
  private entries = new Map<string, Entry>();
  private now: () => number;

  constructor(private deps: LiveChoiceWatchDeps) {
    this.now = deps.now ?? Date.now;
  }

  private entry(session: string): Entry {
    let e = this.entries.get(session);
    if (!e) {
      e = {
        timer: null,
        inFlight: false,
        live: false,
        liveSince: 0,
        probeStart: 0,
        probeStep: 0,
        lastSig: null,
        lastKey: null,
        force: false,
      };
      this.entries.set(session, e);
    }
    return e;
  }

  /** A transcript write: look for a box over the next 30 s (restarts the schedule). */
  probe(session: string): void {
    const e = this.entry(session);
    // While a box is up it is captured anyway, and the probe starts once it is gone.
    if (!e.live) this.startProbe(session, e);
  }

  private startProbe(session: string, e: Entry): void {
    e.probeStart = this.now();
    e.probeStep = 0;
    this.schedule(session, e, PROBE_SCHEDULE_MS[0]);
  }

  /** An answer was just sent: follow the box until it goes away. */
  watch(session: string): void {
    const e = this.entry(session);
    e.live = true;
    e.liveSince = this.now();
    e.force = true;
    this.schedule(session, e, AFTER_ANSWER_DELAY_MS);
  }

  /**
   * A box was seen by someone else's capture (get_highlights, the start-up
   * check): follow it from here. What is news goes to every client, once: the
   * one that asked may be the only one that knows.
   */
  follow(session: string, box: TerminalChoicePrompt): void {
    const e = this.entry(session);
    // An answer was just sent: this may be the old box, and the next look tells anyway.
    if (e.force) return;
    const sig = liveChoiceStateSig(box);
    const key = boxKey(box);
    const isNew = !e.live;
    if (!isNew && sig === e.lastSig) return;
    const appeared = isNew || isOther(key, e.lastKey);
    e.lastSig = sig;
    e.lastKey = key;
    if (isNew) {
      e.live = true;
      e.liveSince = this.now();
      this.schedule(session, e, LIVE_INTERVAL_MS);
    }
    if (appeared) this.deps.onAppeared?.(session, box);
    this.deps.emitUpdate(session);
  }

  isWatching(session: string): boolean {
    return !!this.entries.get(session)?.live;
  }

  stop(session: string): void {
    const e = this.entries.get(session);
    if (e?.timer) clearTimeout(e.timer);
    this.entries.delete(session);
  }

  stopAll(): void {
    for (const e of this.entries.values()) if (e.timer) clearTimeout(e.timer);
    this.entries.clear();
  }

  private schedule(session: string, e: Entry, ms: number): void {
    if (e.timer) clearTimeout(e.timer);
    e.timer = setTimeout(() => {
      e.timer = null;
      void this.tick(session, e);
    }, ms);
    e.timer.unref?.();
  }

  private async tick(session: string, e: Entry): Promise<void> {
    if (this.entries.get(session) !== e) return;
    if (e.inFlight) {
      this.schedule(session, e, LIVE_INTERVAL_MS);
      return;
    }
    e.inFlight = true;
    let box: TerminalChoicePrompt | null = null;
    let readable = true;
    try {
      const pane = await this.deps.capture(session);
      if (pane === null) readable = false;
      else {
        const seen = this.deps.note(session, pane);
        if (seen === undefined) readable = false;
        else box = seen;
      }
    } catch {
      readable = false;
    } finally {
      e.inFlight = false;
    }
    if (this.entries.get(session) !== e) return;

    if (readable) {
      const sig = box ? liveChoiceStateSig(box) : null;
      // A second approval takes the first one's place without a gap, also right after
      // an answer: announced on its own.
      const key = boxKey(box);
      const appeared = (box !== null && e.lastSig === null && !e.force) || isOther(key, e.lastKey);
      e.lastKey = key;
      if (e.force || sig !== e.lastSig) {
        if (e.force || sig !== null || e.lastSig !== null) this.deps.emitUpdate(session);
        e.lastSig = sig;
        e.force = false;
      }
      if (appeared && box) this.deps.onAppeared?.(session, box);
    }

    if (box) {
      if (!e.live) {
        e.live = true;
        e.liveSince = this.now();
      }
      if (this.now() - e.liveSince > LIVE_MAX_MS) {
        this.stop(session);
        return;
      }
      this.schedule(session, e, LIVE_INTERVAL_MS);
      return;
    }
    if (e.live && readable) {
      // The box went away (answered, cancelled): look out for what follows it.
      e.live = false;
      e.lastSig = null;
      this.startProbe(session, e);
      return;
    }
    if (e.live) {
      // Unreadable pane while live: try again, within the cap.
      if (this.now() - e.liveSince > LIVE_MAX_MS) this.stop(session);
      else this.schedule(session, e, LIVE_INTERVAL_MS);
      return;
    }
    // Probing: next step of the schedule, if any.
    e.probeStep++;
    if (e.probeStep >= PROBE_SCHEDULE_MS.length) {
      if (this.now() - e.probeStart < PROBE_WORKING_MAX_MS && this.deps.isWorking?.(session))
        this.schedule(session, e, PROBE_WORKING_INTERVAL_MS);
      return;
    }
    const due = e.probeStart + PROBE_SCHEDULE_MS[e.probeStep];
    this.schedule(session, e, Math.max(0, due - this.now()));
  }
}
