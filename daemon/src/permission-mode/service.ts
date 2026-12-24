/**
 * Per-session Claude Code permission mode: the live state and the mid-session
 * switch (Shift+Tab, one press at a time).
 *
 * State = newest of: the last footer reading (kept until the transcript
 * records something newer: Shift+Tab in an idle session writes nothing there),
 * the transcript, the saved mode. Transcript records from before the (re)launch
 * or the last save do not count: a recreated chat still has its old transcript.
 * A mode seen outside a switch (the user's own Shift+Tab) is saved as well, so a
 * recreate does not fall back to a more permissive launch mode.
 *
 * Switch: idle sessions only. Cycling can pass through bypass, which would let
 * a pending action through, so every press goes through
 * InputInjector.pressKeyGuarded (box, draft, typing) with a fresh idle check
 * and the footer must show the mode we think we are leaving. An unreadable
 * footer stops the switch. Cycle order (2.1.357): auto, manual, accept edits,
 * plan, and bypass before auto only when the session was started with it.
 * Input from Companion waits meanwhile (InputInjector.withHold). A switch that
 * stops on bypass on its way elsewhere presses once more to leave it.
 */
import { parsePaneFooter } from '../background-work';
import type { TranscriptPermissionMode } from '../model/transcript-state';
import type { GuardedKeyResult } from '../input-injector';
import { isPermissionMode, paneShowsWork, PERMISSION_MODES, PERMISSION_MODE_LABELS } from './modes';
import type {
  PermissionMode,
  PermissionModeResponse,
  PermissionModeState,
  SetPermissionModeOutcome,
  SetPermissionModeReason,
  SetPermissionModeRequest,
  SetPermissionModeResponse,
} from './protocol';

export const MAX_PRESSES = 6;
/** How long the footer may take to change after a press (seen: under 1.2 s). */
export const FOOTER_TIMEOUT_MS = 3000;
const FOOTER_POLL_MS = 200;
/** Tries to leave bypass after a switch stopped on it. */
const LEAVE_BYPASS_TRIES = 3;
/** lookOnce: how often an unreadable screen (still starting) is tried again. */
const LOOK_MAX_TRIES = 6;
const LOOK_RETRY_MS = 5000;

export const BYPASS_UNAVAILABLE =
  'Only a chat started in bypass can switch to it. Start a new chat in bypass instead.';
export const BYPASS_PLAN_NOTE =
  "This chat was started in bypass, so plan mode won't ask before most edits or commands.";
export const CODEX_MODE_NOTE = "Codex's permissions are set when the chat starts.";

export interface PermissionModeServiceDeps {
  agentOf(sessionId: string): 'claude' | 'codex';
  transcriptState(sessionId: string): TranscriptPermissionMode | null;
  /**
   * `launched` = what the running process was started with (default: `mode`);
   * `mode` = what a recreate uses; `at` = when it was launched or saved.
   */
  launchConfig(
    sessionId: string
  ): { mode?: PermissionMode; launched?: 'default' | PermissionMode; at?: number } | undefined;
  /** Remember a confirmed mode (recreate keeps it) and when it was seen. */
  saveMode(sessionId: string, mode: PermissionMode, at: number): void;
  /** A turn, background agent or background shell is running. */
  isWorking(sessionId: string): boolean;
  /** The transcript or the last capture shows something waiting on the user. */
  hasPendingPrompt(sessionId: string): boolean;
  sessionExists(sessionId: string): Promise<boolean>;
  /** ANSI pane capture; '' when it cannot be read. */
  capture(sessionId: string): Promise<string>;
  /**
   * Shift+Tab behind the injector's guards; `check` has the last word on the
   * same capture. `attended`: a draft or typing does not stop it, a box does.
   */
  pressCycleKey(
    sessionId: string,
    check: (pane: string) => boolean,
    opts?: { attended?: boolean }
  ): Promise<GuardedKeyResult>;
  /** Keep Companion's own input away from the session while `fn` runs. */
  withHold?<T>(sessionId: string, fn: () => Promise<T>): Promise<T>;
  broadcast(sessionId: string, state: PermissionModeState | null): void;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  log?(line: string): void;
}

interface PaneReading {
  /** null = the footer became unreadable during a switch. */
  mode: PermissionMode | null;
  /** Transcript position when it was read. */
  seq: number;
}

interface Refusal {
  reason: SetPermissionModeReason;
  message: string;
}

const BUSY: Refusal = {
  reason: 'busy',
  message: 'The session is working. Change the mode when it is idle.',
};
const PROMPT: Refusal = {
  reason: 'prompt',
  message: 'The session is waiting on a question or approval. Answer it first.',
};
const UNREADABLE: Refusal = {
  reason: 'not_verified',
  message: 'The current mode could not be read from the terminal, so nothing was pressed.',
};

function refusalOf(r: Extract<GuardedKeyResult, { ok: false }>): Refusal {
  switch (r.reason) {
    case 'draft':
      return {
        reason: 'draft',
        message: 'The terminal has an unsent draft. Send or clear it first.',
      };
    case 'typing':
      return {
        reason: 'typing',
        message: 'Someone is typing in the terminal. Try again in a moment.',
      };
    case 'trust':
    case 'choice':
      return PROMPT;
    case 'no_session':
      return { reason: 'no_session', message: 'The session is not running.' };
    default:
      return { reason: 'not_verified', message: r.message };
  }
}

export class PermissionModeService {
  private panes = new Map<string, PaneReading>();
  private sawBypass = new Set<string>();
  private noBypass = new Set<string>();
  private switching = new Map<string, Promise<SetPermissionModeResponse>>();
  private lastSent = new Map<string, string>();
  /** Left in bypass by a switch that only passed through: not a choice, never saved. */
  private strayBypass = new Set<string>();
  private looks = new Map<string, { tries: number; next: number }>();
  /** Looks run one after the other: a restart asks for every session at once. */
  private lookQueue: Promise<void> = Promise.resolve();

  constructor(private deps: PermissionModeServiceDeps) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private sleep(ms: number): Promise<void> {
    return this.deps.sleep ? this.deps.sleep(ms) : new Promise((r) => setTimeout(r, ms));
  }

  private log(line: string): void {
    (this.deps.log ?? console.log)(`PermissionMode: ${line}`);
  }

  private setPane(sessionId: string, mode: PermissionMode | null): void {
    this.panes.set(sessionId, { mode, seq: this.deps.transcriptState(sessionId)?.seq ?? 0 });
    if (mode === 'bypassPermissions') {
      this.sawBypass.add(sessionId);
      this.noBypass.delete(sessionId);
    }
  }

  /** A footer was read from a capture (any capture: background-work.ts). */
  notePane(sessionId: string, mode: PermissionMode): void {
    if (this.deps.agentOf(sessionId) !== 'claude') return;
    this.setPane(sessionId, mode);
    if (!this.switching.has(sessionId)) this.persist(sessionId, mode, this.now());
    this.refresh(sessionId);
  }

  /** Save a mode nobody asked for through us (the footer or the transcript shows it). */
  private persist(sessionId: string, mode: PermissionMode, at: number): void {
    if (mode !== 'bypassPermissions') this.strayBypass.delete(sessionId);
    else if (this.strayBypass.has(sessionId)) return;
    const c = this.deps.launchConfig(sessionId);
    if (!c) return;
    const recorded = this.deps.transcriptState(sessionId)?.at ?? 0;
    // The same mode again only matters when a newer record would outrank it.
    if (c.mode === mode && recorded <= (c.at ?? 0)) return;
    this.deps.saveMode(sessionId, mode, at);
  }

  /**
   * One footer capture for a session nothing was read from yet (daemon restart,
   * recreate). Cheap to call often; an unreadable screen is tried again a few times.
   */
  lookOnce(sessionId: string): void {
    if (this.panes.has(sessionId) || this.switching.has(sessionId)) return;
    if (this.deps.agentOf(sessionId) !== 'claude') return;
    const look = this.looks.get(sessionId) ?? { tries: 0, next: 0 };
    if (look.tries >= LOOK_MAX_TRIES || this.now() < look.next) return;
    this.looks.set(sessionId, { tries: look.tries + 1, next: this.now() + LOOK_RETRY_MS });
    this.lookQueue = this.lookQueue.then(async () => {
      if (this.panes.has(sessionId) || this.switching.has(sessionId)) return;
      const { mode } = await this.read(sessionId);
      if (mode) this.notePane(sessionId, mode);
    });
  }

  /** The session was (re)created: readings of the old process no longer apply. */
  forget(sessionId: string): void {
    this.panes.delete(sessionId);
    this.sawBypass.delete(sessionId);
    this.noBypass.delete(sessionId);
    this.strayBypass.delete(sessionId);
    this.looks.delete(sessionId);
  }

  /** Current mode (null: Codex, or nothing is known). */
  stateFor(sessionId: string): PermissionModeState | null {
    if (this.deps.agentOf(sessionId) !== 'claude') return null;
    const c = this.deps.launchConfig(sessionId);
    const t = this.deps.transcriptState(sessionId);
    const p = this.panes.get(sessionId);
    // A record without a time counts only against a footer reading (by its position).
    const since = (at: number) => (t?.at === undefined ? !!p : t.at > at);
    const news = t && (c?.at === undefined || since(c.at)) ? t : null;
    if (p && (!news || news.seq === p.seq)) return p.mode ? { mode: p.mode, source: 'pane' } : null;
    if (news) return { mode: news.mode, source: 'transcript' };
    return c?.mode ? { mode: c.mode, source: 'launch' } : null;
  }

  /** Bypass is in the Shift+Tab cycle only when the process was started with it. */
  private bypassInCycle(sessionId: string): 'yes' | 'no' | 'unknown' {
    if (this.sawBypass.has(sessionId)) return 'yes';
    if (this.noBypass.has(sessionId)) return 'no';
    const c = this.deps.launchConfig(sessionId);
    const launched = c?.launched ?? c?.mode;
    // No flag: the user's own settings decide.
    if (!launched || launched === 'default') return 'unknown';
    return launched === 'bypassPermissions' ? 'yes' : 'no';
  }

  async options(sessionId: string): Promise<PermissionModeResponse> {
    if (this.deps.agentOf(sessionId) !== 'claude') {
      return { current: null, options: [], canSwitch: false, note: CODEX_MODE_NOTE };
    }
    if (!this.switching.has(sessionId)) {
      const { mode } = await this.read(sessionId);
      if (mode) this.notePane(sessionId, mode);
    }
    const bypass = this.bypassInCycle(sessionId);
    return {
      current: this.stateFor(sessionId),
      options: PERMISSION_MODES.map((mode) => ({
        mode,
        ...(mode === 'bypassPermissions' && bypass === 'no'
          ? { unavailable: BYPASS_UNAVAILABLE }
          : {}),
      })),
      canSwitch: true,
      ...(bypass === 'yes' ? { note: BYPASS_PLAN_NOTE } : {}),
    };
  }

  /** Choices for a new Claude session. */
  launchOptions(): PermissionModeResponse {
    return { current: null, options: PERMISSION_MODES.map((mode) => ({ mode })), canSwitch: false };
  }

  /** Broadcast when the state changed since the last broadcast (cheap; call on activity). */
  refresh(sessionId: string): void {
    // Modes passed through during a switch are not news; the result is.
    if (this.switching.has(sessionId)) return;
    const state = this.stateFor(sessionId);
    if (state?.source === 'transcript')
      this.persist(sessionId, state.mode, this.deps.transcriptState(sessionId)?.at ?? this.now());
    const key = state ? state.mode : '';
    if ((this.lastSent.get(sessionId) ?? '') === key) return;
    this.lastSent.set(sessionId, key);
    this.deps.broadcast(sessionId, state);
  }

  async request(req: SetPermissionModeRequest): Promise<SetPermissionModeResponse> {
    const { sessionId, mode } = req;
    const refuse = (r: Refusal): SetPermissionModeResponse => ({
      outcome: 'refused',
      ...r,
      state: this.stateFor(sessionId),
    });
    if (!isPermissionMode(mode))
      return refuse({ reason: 'invalid', message: 'Unknown permission mode.' });
    if (this.deps.agentOf(sessionId) !== 'claude')
      return refuse({ reason: 'unsupported', message: CODEX_MODE_NOTE });
    if (!(await this.deps.sessionExists(sessionId)))
      return refuse({ reason: 'no_session', message: 'The session is not running.' });

    // One switch at a time per session, in the order they were asked for.
    const before = this.switching.get(sessionId);
    const run = (async () => {
      await before?.catch(() => undefined);
      const go = () => this.switchTo(sessionId, mode);
      return this.deps.withHold ? this.deps.withHold(sessionId, go) : go();
    })();
    this.switching.set(sessionId, run);
    try {
      return await run;
    } finally {
      if (this.switching.get(sessionId) === run) {
        this.switching.delete(sessionId);
        // Where a switch stopped is where the chat is now.
        const at = this.panes.get(sessionId)?.mode;
        if (at) this.persist(sessionId, at, this.now());
        this.refresh(sessionId);
      }
    }
  }

  /** Capture and read the footer; remembers a readable mode. */
  private async read(
    sessionId: string
  ): Promise<{ pane: string; mode: PermissionMode | undefined }> {
    let pane = '';
    try {
      pane = await this.deps.capture(sessionId);
    } catch {
      /* unreadable */
    }
    const mode = parsePaneFooter(pane)?.mode;
    if (mode) this.setPane(sessionId, mode);
    return { pane, mode };
  }

  private async switchTo(
    sessionId: string,
    target: PermissionMode
  ): Promise<SetPermissionModeResponse> {
    const { pane, mode: start } = await this.read(sessionId);
    const end = (
      outcome: SetPermissionModeOutcome,
      r?: Refusal,
      state = this.stateFor(sessionId)
    ): SetPermissionModeResponse => {
      this.log(`"${sessionId}" -> ${target}: ${outcome}${r ? ` (${r.reason}: ${r.message})` : ''}`);
      return { outcome, ...(r ?? {}), state };
    };
    if (start === target) {
      this.deps.saveMode(sessionId, target, this.now());
      return end('unchanged');
    }
    const blocked = this.blocked(sessionId, pane);
    if (blocked) return end('refused', blocked);
    if (!start) return end('not_applied', UNREADABLE);
    if (target === 'bypassPermissions' && this.bypassInCycle(sessionId) === 'no')
      return end('refused', { reason: 'unavailable', message: BYPASS_UNAVAILABLE });

    let cur = start;
    let presses = 0;
    /** One press + footer check; a refusal means stop here. */
    const step = async (): Promise<Refusal | null> => {
      const r = await this.press(sessionId, cur);
      if ('reason' in r) return r;
      presses++;
      cur = r.mode;
      return null;
    };
    const markStray = () => {
      const now = this.panes.get(sessionId)?.mode;
      if (now === 'bypassPermissions' && start !== now && target !== now)
        this.strayBypass.add(sessionId);
    };
    const stopped = async (r: Refusal): Promise<SetPermissionModeResponse> => {
      if (presses === 0) return end(r.reason === 'not_verified' ? 'not_applied' : 'refused', r);
      if (target !== 'bypassPermissions' && start !== 'bypassPermissions') {
        if ((await this.leaveBypass(sessionId)) === target) {
          this.deps.saveMode(sessionId, target, this.now());
          return end('applied');
        }
      }
      markStray();
      const state = this.stateFor(sessionId);
      const where = state
        ? `The chat is now in ${PERMISSION_MODE_LABELS[state.mode]}.`
        : 'Check the mode in the terminal.';
      return end('not_applied', { ...r, message: `Stopped partway. ${r.message} ${where}` });
    };

    for (let i = 0; i < MAX_PRESSES; i++) {
      const r = await step();
      if (r) return await stopped(r);
      if (cur === target) {
        this.deps.saveMode(sessionId, target, this.now());
        return end('applied');
      }
      if (cur === start) break;
    }
    // Not in the cycle: go back to where the chat was.
    for (let i = 0; i < MAX_PRESSES && cur !== start; i++) {
      const r = await step();
      if (r) return await stopped(r);
    }
    if (cur !== start && cur === 'bypassPermissions')
      cur = (await this.leaveBypass(sessionId)) ?? cur;
    markStray();
    if (target === 'bypassPermissions') this.noBypass.add(sessionId);
    return end('not_applied', {
      reason: 'unavailable',
      message:
        target === 'bypassPermissions'
          ? BYPASS_UNAVAILABLE
          : `${PERMISSION_MODE_LABELS[target]} is not available in this chat. It is in ${PERMISSION_MODE_LABELS[cur]}.`,
    });
  }

  /** Why no key may be pressed now, judged on this capture and the transcript. */
  private blocked(sessionId: string, pane: string): Refusal | null {
    if (this.deps.isWorking(sessionId) || paneShowsWork(pane)) return BUSY;
    if (this.deps.hasPendingPrompt(sessionId)) return PROMPT;
    return null;
  }

  /**
   * The switch stopped while only passing through: when the footer says
   * bypass, press on to the next mode, also while the session works or someone
   * types. Never with a box on screen (Shift+Tab can answer one). Returns the
   * mode it left for, null when nothing was pressed or it is still in bypass.
   */
  private async leaveBypass(sessionId: string): Promise<PermissionMode | null> {
    for (let i = 0; i < LEAVE_BYPASS_TRIES; i++) {
      if (i > 0) await this.sleep(FOOTER_POLL_MS * 2);
      const { mode } = await this.read(sessionId);
      if (mode && mode !== 'bypassPermissions') return i > 0 ? mode : null;
      const r = await this.press(sessionId, 'bypassPermissions', { leaving: true });
      if ('mode' in r) {
        this.log(`"${sessionId}" stopped in bypass on the way; moved on to ${r.mode}`);
        return r.mode;
      }
    }
    this.log(`"${sessionId}" could not leave bypass`);
    return null;
  }

  /** One guarded Shift+Tab from `from`; the mode the footer shows afterwards, or why it stopped. */
  private async press(
    sessionId: string,
    from: PermissionMode,
    opts: { leaving?: boolean } = {}
  ): Promise<{ mode: PermissionMode } | Refusal> {
    let why: Refusal | null = null;
    const check = (pane: string) => {
      why = opts.leaving ? null : this.blocked(sessionId, pane);
      if (!why && parsePaneFooter(pane)?.mode !== from) {
        why = { reason: 'not_verified', message: 'The mode changed in the terminal meanwhile.' };
      }
      return !why;
    };
    const sent = await this.deps.pressCycleKey(
      sessionId,
      check,
      opts.leaving ? { attended: true } : undefined
    );
    if (!sent.ok) return why ?? refusalOf(sent);
    const deadline = this.now() + FOOTER_TIMEOUT_MS;
    let last: PermissionMode | undefined;
    while (this.now() < deadline) {
      await this.sleep(FOOTER_POLL_MS);
      last = (await this.read(sessionId)).mode;
      if (last && last !== from) return { mode: last };
    }
    if (last) return { reason: 'not_verified', message: 'The terminal did not react to the key.' };
    // Pressed, and the footer no longer says which mode it is: claim nothing.
    this.setPane(sessionId, null);
    return { reason: 'not_verified', message: 'The terminal no longer shows its mode.' };
  }
}
