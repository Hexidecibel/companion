import { trySub, tmuxKind } from './impact/sub';
import {
  TMUX_OPERATION_TIMEOUT_MS,
  INPUT_LOG_PREVIEW_LENGTH,
  POST_CHOICE_DELAY_MS,
  BOX_CAPTURE_LINES,
  DEFAULT_PANE_CAPTURE_LINES,
  OVERLAY_DISMISS_DELAY_MS,
} from './constants';
import { incrementTmuxOperations } from './metrics';
import { literalTextCommands, loadBufferArgs } from './tmux-text';
import { impact } from './impact/state';
import {
  defaultAgent,
  getAgentAdapter,
  listAgentIds,
  type AgentAdapter,
  type KeyStep,
} from './agents';
import type { TerminalChoicePrompt, TrustLayout } from './types';
import { BoxAppearances } from './box-appearance';
import { boxSignature, normalizeChoice, unreadableSource } from './pending-prompt';
import { stripAnsi } from './agents/claude/pane-text';
import { secondsSinceClientActivity, refusalFor, type InputRefusal } from './prompt-guard';
import {
  AUQ_READ_RETRIES,
  AUQ_VERIFY_DELAY_MS,
  driveClaudeAuq,
  type AuqAnswer,
  type AuqError,
  type AuqOutcome,
} from './agents/claude/auq-driver';

/** An attached client that pressed a key within this many seconds = someone is typing. */
export const TYPING_QUIET_S = 2;
/** How long a send waits for the typing to pause before it is refused. */
export const TYPING_MAX_WAIT_MS = 3000;
const TYPING_POLL_MS = 500;
/** After a send to an agent with `verifySubmit`: wait this long, then look at its prompt box. */
export const SUBMIT_CHECK_MS = 600;

/** Codex collapses a long paste in its composer to this placeholder. */
const PASTED_PLACEHOLDER_RE = /^\[Pasted Content \d+ chars\]/i;

/**
 * The prompt box still holds the text just sent (whitespace ignored: the
 * composer wraps and may show only part of a tall draft).
 */
export function draftHoldsSentText(draft: string, sent: string): boolean {
  const d = draft.replace(/\s+/g, '');
  if (!d) return false;
  if (PASTED_PLACEHOLDER_RE.test(draft.trim())) return true;
  const s = sent.replace(/\s+/g, '');
  return s.includes(d.slice(0, 80)) || s.includes(d.slice(-80));
}

export type SendInputResult =
  | { ok: true }
  | ({ ok: false } & (
      | InputRefusal
      | { reason: 'no_session' | 'tmux_error'; code: string; message: string }
    ));

export type GuardedKeyResult =
  | { ok: true }
  | {
      ok: false;
      /** 'blocked' = the caller's check, an overlay, or no readable prompt box. */
      reason: InputRefusal['reason'] | 'no_session' | 'tmux_error' | 'blocked';
      message: string;
    };

export interface ChoiceSendOptions {
  /**
   * The USER answered in the app. Everyone else (babysit, Herald,
   * auto-approval) is refused while a start-up prompt is on screen.
   */
  answerTrust?: boolean;
  /**
   * The card tapped was the trust prompt; if it is gone, send nothing (a digit
   * or Enter would land in the composer).
   */
  promptKind?: 'trust';
  /**
   * Signature (normalizeChoice) of the box being answered: nothing is sent once
   * another box, or none, is on screen. An auto-mode confirmation is refused
   * without it (it can run out at any moment, and only the user answers it).
   */
  expectBox?: string;
  /** AskUserQuestion: move to the previous / next question instead of answering. */
  navigate?: 'back' | 'next';
  /** AskUserQuestion: the user's explicit Submit (a one-question multi-select confirms the review). */
  submit?: boolean;
  /** AskUserQuestion: signature (normalizeChoice) of the box answered; any other gets nothing. */
  expectAuq?: string;
  /**
   * Also a box whose top is not on the terminal. The user's app says so on the
   * card; auto-approval goes by the tool. Nobody else may answer it.
   */
  partlyHidden?: boolean;
  /** Signature of the box answered, whichever kind it is (Herald, babysit). */
  expectSignature?: string;
}

export type ChoiceSendError =
  | AuqError
  | 'no_session'
  | 'refused'
  /** The key was sent and the screen looks the same: nobody can tell whether it was taken. */
  | 'choice_unclear';

/** The answer may have arrived: only the user decides whether to give it again. */
export const UNCLEAR_CHOICE_MESSAGE =
  'The key was sent, but the terminal still shows the same prompt, so it is unclear whether it was taken. Check the terminal before you answer again.';

export type ChoiceSendResult =
  | { ok: true; outcome?: AuqOutcome }
  | {
      ok: false;
      error: ChoiceSendError;
      message?: string;
    };

/** After answering any other box: Claude takes it away within a second. */
const BOX_VERIFY_POLLS = 10;
const BOX_VERIFY_DELAY_MS = 250;
/** Claude writes a "No" given in the terminal to the transcript within ~150 ms. */
const TERMINAL_ANSWER_SETTLE_MS = 300;
/** After answering a trust prompt: how long it may stay on screen. */
const TRUST_VERIFY_POLLS = 6;
const TRUST_VERIFY_DELAY_MS = 500;

/** How long input to a held session (withHold) waits before it is refused. */
export const HOLD_MAX_WAIT_MS = 8000;
/** An auto-mode box with less time left than this is not answered: the key could miss it. */
const MIN_SECONDS_LEFT = 2;

/** Digits of the numbered rows at the bottom of a pane, from the last "1." on. */
function rowNumbers(pane: string): string[] {
  const nums = stripAnsi(pane)
    .split('\n')
    .flatMap((l) => /^\s*[❯›>]?\s*(\d)[.)] \S/.exec(l)?.[1] ?? []);
  const last = nums.slice(Math.max(0, nums.lastIndexOf('1')));
  return last.every((n, i) => n === String(i + 1)) ? last : [];
}

/** Text goes into a field of this box, and Enter there approves nothing. */
const takesText = (box: TerminalChoicePrompt | null): boolean =>
  box?.textField === 'plan' ||
  (box?.auq?.screen === 'question' &&
    !box.auq.unreadable &&
    !!box.auq.other &&
    box.auq.cursor === box.options.length);

export interface InputInjectorOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface TmuxResult {
  /** 0 on success; non-zero (or null for signal kills) on failure. */
  status: number | null;
  stdout: string;
  stderr: string;
  /** True if the process was killed by the timeout watchdog. */
  timedOut: boolean;
}

export class InputInjector {
  private defaultSession: string;
  private activeSession: string;
  private sendLock: Promise<void> = Promise.resolve();
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;

  /**
   * TUI knowledge (prompt box, overlays, text / choice / interrupt keys) for
   * the agent in a pane. The watcher knows which agent runs where
   * (`setAgentResolver`); without it every pane is Claude.
   */
  private agentResolver: (session: string) => AgentAdapter = () => defaultAgent();
  private pasteSeq = 0;

  /** Tells boxes that look the same apart; one for everyone who reads or answers them. */
  readonly boxes: BoxAppearances;

  constructor(tmuxSession: string, opts: InputInjectorOptions = {}) {
    this.defaultSession = tmuxSession;
    this.activeSession = tmuxSession;
    this.now = opts.now || Date.now;
    this.sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.boxes = new BoxAppearances(this.now);
  }

  /** Which agent runs in each tmux session (SessionWatcher.agentFor). */
  setAgentResolver(resolve: (session: string) => AgentAdapter): void {
    this.agentResolver = resolve;
  }

  /** Called after text reached a session (the watcher re-checks a fresh Codex's rollout). */
  setAfterSend(fn: (session: string) => void): void {
    this.afterSend = fn;
  }
  private afterSend: ((session: string) => void) | null = null;

  /** Called after a choice reached a session (the watcher re-reads a start-up prompt). */
  setAfterChoice(fn: (session: string) => void): void {
    this.afterChoice = fn;
  }
  private afterChoice: ((session: string) => void) | null = null;

  /** The agent in a tmux session (falls back to Claude on any resolver error). */
  agentFor(session: string): AgentAdapter {
    try {
      return this.agentResolver(session) || defaultAgent();
    } catch {
      return defaultAgent();
    }
  }

  /**
   * Run a `tmux` subprocess WITHOUT blocking the event loop.
   *
   * Replaces the former `spawnSync` calls: a synchronous tmux invocation that
   * stalled (e.g. a wedged server) would freeze the daemon's single thread past
   * the WebSocket pong window, causing false-positive client disconnects.
   *
   * Per the project's subprocess-safety rule this enforces a hard timeout with a
   * SIGKILL escalation (execFile's `timeout` + `killSignal: 'SIGKILL'`), and it
   * never rejects — the result mirrors spawnSync's `{ status, stdout, stderr }`
   * shape so existing call-site checks (`result.status !== 0`,
   * `result.stdout?.toString()`) keep working unchanged.
   */
  private async runTmux(args: string[], input?: string): Promise<TmuxResult> {
    const r = await trySub(tmuxKind(args, 'injector'), 'tmux', args, {
      timeoutMs: TMUX_OPERATION_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      input,
    });
    // A non-numeric code (ENOENT, spawn failure) is status 1, like before.
    const status = !r.error ? 0 : r.code >= 0 ? r.code : 1;
    return { status, stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut };
  }

  /** Sessions no input may reach right now, with the end of the hold. */
  private holds = new Map<string, Promise<void>>();

  /**
   * Run `fn` while text, choices and keys from anywhere else in the daemon
   * wait for `session` (the permission mode switch: a message must not start a
   * turn in a mode that is only passed through). pressKeyGuarded and the
   * user's interrupt are not held.
   */
  async withHold<T>(session: string, fn: () => Promise<T>): Promise<T> {
    let end: () => void;
    const hold = new Promise<void>((r) => {
      end = r;
    });
    this.holds.set(session, hold);
    try {
      // Input already on its way goes first.
      await this.sendLock;
      return await fn();
    } finally {
      if (this.holds.get(session) === hold) this.holds.delete(session);
      end!();
    }
  }

  /** Wait (outside the send lock) for a hold to end; false when it takes too long. */
  async holdOver(session: string): Promise<boolean> {
    if (!this.holds.has(session)) return true;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<false>((r) => {
      timer = setTimeout(() => r(false), HOLD_MAX_WAIT_MS);
      timer.unref?.();
    });
    try {
      for (;;) {
        const hold = this.holds.get(session);
        if (!hold) return true;
        if ((await Promise.race([hold.then(() => true), late])) === false) {
          console.log(`Input to '${session}' refused: its permission mode is being changed`);
          return false;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Send input to the active session (or a specific session if provided)
   * Uses a lock to prevent concurrent sends from interleaving
   */
  async sendInput(input: string, targetSession?: string): Promise<boolean> {
    return (await this.sendInputDetailed(input, targetSession)).ok;
  }

  /**
   * Free text into Claude's prompt box, guarded against collisions with the
   * user: refused when the box already holds an unsent draft (typing would
   * append to it and Enter would send both), and deferred (then refused) while
   * an attached client typed within the last TYPING_QUIET_S seconds. Choice
   * answers (`sendChoice`) never come here: a choice box replaces the prompt box.
   */
  async sendInputDetailed(input: string, targetSession?: string): Promise<SendInputResult> {
    if (!(await this.holdOver(targetSession || this.activeSession)))
      return { ok: false, ...refusalFor('switching') };
    // Wait for any pending send to complete before starting this one
    const previousLock = this.sendLock;
    let releaseLock: () => void;
    this.sendLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });

    try {
      await previousLock;

      const session = targetSession || this.activeSession;
      const agent = this.agentFor(session);

      // First, check if the tmux session exists
      const checkResult = await this.runTmux(['has-session', '-t', session]);
      if (checkResult.status !== 0) {
        console.error(`Tmux session '${session}' not found`);
        return {
          ok: false,
          reason: 'no_session',
          code: 'tmux_session_not_found',
          message: 'The session is not running.',
        };
      }

      // A bare Ctrl+C character (the app's "/cancel" quick command) is the
      // agent's interrupt, not text: Codex quits on a literal Ctrl+C, and Claude's
      // boxes would take the Enter after it.
      if (input === '\x03' && (agent.id !== 'claude' || (await this.boxIsUp(session, agent)))) {
        const refusal = await this.unreadableBoxRefusal(session, agent);
        if (refusal) return refusal;
        const sent = await this.runSteps(session, agent.terminal.interruptKeys(), 'interrupt');
        return sent
          ? { ok: true }
          : {
              ok: false,
              reason: 'tmux_error',
              code: 'send_failed',
              message: 'Failed to interrupt',
            };
      }

      if (!(await this.waitForTypingPause(session))) {
        impact.count('inputCollisions');
        console.log(`Input to '${session}' refused: an attached client is typing`);
        return { ok: false, ...refusalFor('typing') };
      }

      // Text answers whatever box is up: its Enter picks the highlighted row
      // ("Yes" on an approval, "trust" on the start-up prompt). The user answers
      // those as a choice; text is refused, also when the screen cannot be read.
      let pane = await this.captureForGuard(session);
      const refuseBox = (blocking: 'trust' | 'choice'): SendInputResult => {
        impact.count('inputCollisions');
        console.log(
          `Input to '${session}' refused: ${blocking === 'trust' ? 'the trust prompt' : 'a choice box'} is on screen`
        );
        return { ok: false, ...refusalFor(blocking, agent.displayName) };
      };
      if (pane !== null) {
        const blocking = this.blockingBox(agent, pane);
        if (blocking) return refuseBox(blocking);
        // Codex's start-up update prompt: the paste is dropped and Enter picks
        // "Update now" (a global npm install, then Codex quits).
        if (agent.terminal.classifyStartupPane(pane) === 'update_prompt') {
          impact.count('inputCollisions');
          console.log(`Input to '${session}' refused: the update prompt is on screen`);
          return {
            ok: false,
            ...refusalFor('choice', agent.displayName),
            message: `Not sent: ${agent.displayName} is asking whether to update itself. Pick Update now or Skip in its terminal, then send again.`,
          };
        }
      }
      // Dismiss any TUI overlay, then make sure the prompt box holds no draft.
      if (pane !== null && agent.terminal.detectOverlay(pane)) {
        console.log(`Overlay detected in session '${session}', sending Escape to dismiss`);
        await this.runTmux(['send-keys', '-t', session, 'Escape']);
        await this.sleep(OVERLAY_DISMISS_DELAY_MS);
        pane = await this.captureForGuard(session);
        // It may have covered a box.
        const under = pane !== null && this.blockingBox(agent, pane);
        if (under) return refuseBox(under);
      }
      if (pane === null) {
        console.log(`Input to '${session}' refused: its screen could not be read`);
        return {
          ok: false,
          reason: 'tmux_error',
          code: 'send_failed',
          message: 'Not sent: the terminal could not be read. Try again.',
        };
      }
      {
        const box = agent.terminal.readPromptBox(pane);
        if (box.found && box.draft) {
          impact.count('inputCollisions');
          console.log(
            `Input to '${session}' refused: the prompt has an unsent draft (${box.draft.length} chars)`
          );
          return { ok: false, ...refusalFor('draft') };
        }
      }

      const sent = await this.doSendInput(input, session, agent);
      if (
        sent &&
        agent.terminal.verifySubmit &&
        (await this.leftInPromptBox(session, agent, input))
      ) {
        return {
          ok: false,
          reason: 'draft',
          code: 'prompt_has_draft',
          message: `Not sent: ${agent.displayName} did not take the message, it is still in the terminal's prompt. Press Enter there, or clear it and send again.`,
        };
      }
      if (sent && this.afterSend) {
        try {
          this.afterSend(session);
        } catch {
          // an observer never fails a send
        }
      }
      return sent
        ? { ok: true }
        : {
            ok: false,
            reason: 'tmux_error',
            code: 'send_failed',
            message: 'Failed to send input to session',
          };
    } finally {
      releaseLock!();
    }
  }

  /** The box on screen that input must not reach: the trust prompt, or a choice box. */
  private blockingBox(agent: AgentAdapter, pane: string): 'trust' | 'choice' | null {
    const choice = agent.terminal.detectActiveChoicePrompt(pane);
    if (!choice) return null;
    return choice.kind === 'trust' ? 'trust' : 'choice';
  }

  private async boxIsUp(session: string, agent: AgentAdapter): Promise<boolean> {
    const pane = await this.captureForGuard(session);
    return pane === null || this.blockingBox(agent, pane) !== null;
  }

  /** A box that only the terminal answers gets no key, not even the interrupt. */
  private async unreadableBoxRefusal(
    session: string,
    agent: AgentAdapter
  ): Promise<Exclude<SendInputResult, { ok: true }> | null> {
    const pane = await this.captureForGuard(session);
    if (pane === null)
      return {
        ok: false,
        reason: 'tmux_error',
        code: 'send_failed',
        message: 'Not stopped: the terminal could not be read. Try again.',
      };
    if (!unreadableSource(agent.terminal.detectActiveChoicePrompt(pane))) return null;
    return {
      ok: false,
      reason: 'choice',
      code: 'prompt_waiting',
      message:
        'Not stopped: the terminal shows a prompt this app cannot read. Open the terminal to answer or cancel it.',
    };
  }

  /**
   * One key into the bare prompt box (Shift+Tab), behind the same guards as
   * text but stricter: refused on any box or overlay, a draft, recent typing,
   * and when the pane or its prompt box cannot be read. `check` sees the same
   * capture last, under the send lock, right before the key.
   * `attended`: a draft or someone typing does not stop it (a box always does).
   */
  async pressKeyGuarded(
    key: string,
    session: string,
    check: (pane: string) => boolean,
    opts: { attended?: boolean } = {}
  ): Promise<GuardedKeyResult> {
    const previousLock = this.sendLock;
    let releaseLock: () => void;
    this.sendLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const refuse = (
      reason: Extract<GuardedKeyResult, { ok: false }>['reason'],
      message: string
    ): GuardedKeyResult => {
      console.log(`Key ${key} to '${session}' not sent: ${reason}`);
      return { ok: false, reason, message };
    };
    try {
      await previousLock;
      const agent = this.agentFor(session);
      if ((await this.runTmux(['has-session', '-t', session])).status !== 0)
        return refuse('no_session', 'The session is not running.');
      if (!opts.attended && !(await this.waitForTypingPause(session)))
        return refuse('typing', refusalFor('typing').message);
      const pane = await this.captureForGuard(session);
      if (pane === null) return refuse('tmux_error', 'The terminal could not be read.');
      const box = this.blockingBox(agent, pane);
      if (box) return refuse(box, refusalFor(box, agent.displayName).message);
      const prompt = agent.terminal.readPromptBox(pane);
      if (!prompt.found) return refuse('blocked', 'The prompt box is not on screen.');
      if (prompt.draft && !opts.attended) return refuse('draft', refusalFor('draft').message);
      if (!check(pane)) return refuse('blocked', 'The session is not ready for it.');
      return (await this.runSteps(session, [{ type: 'key', key }], 'guarded key'))
        ? { ok: true }
        : refuse('tmux_error', 'The key could not be sent.');
    } finally {
      releaseLock!();
    }
  }

  /**
   * The text just sent is still sitting in the agent's prompt box: Enter is
   * pressed once more, and true is returned if even that did not submit it.
   * Fails open (false) when the pane cannot be read or shows something else
   * (an approval box, a running turn with an empty composer).
   */
  private async leftInPromptBox(
    session: string,
    agent: AgentAdapter,
    input: string
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.sleep(SUBMIT_CHECK_MS);
      const pane = await this.captureForGuard(session);
      if (pane === null) return false;
      const box = agent.terminal.readPromptBox(pane);
      if (!box.found || !draftHoldsSentText(box.draft, input)) return false;
      if (attempt === 0) {
        console.log(
          `Input to '${session}' still in the prompt box after send; pressing Enter again`
        );
        if (!(await this.runSteps(session, [{ type: 'key', key: 'Enter' }], 'resubmit')))
          return true;
      }
    }
    console.log(`Input to '${session}' was not submitted: still in the prompt box`);
    return true;
  }

  /** `capture-pane -e` of the bottom of the pane; null when it cannot be read, also at a second try. */
  private async captureForGuard(session: string): Promise<string | null> {
    return (await this.captureOnce(session)) ?? (await this.captureOnce(session));
  }

  private async captureOnce(session: string): Promise<string | null> {
    try {
      const at = this.now();
      const r = await this.runTmux([
        'capture-pane',
        '-t',
        session,
        '-p',
        '-e',
        '-S',
        `-${BOX_CAPTURE_LINES}`,
      ]);
      if (r.status !== 0) return null;
      this.boxes.captured(session, r.stdout, at);
      return r.stdout;
    } catch {
      return null;
    }
  }

  /** Seconds since an attached client's last keypress (null: none attached / unknown). */
  private async clientIdleSeconds(session: string): Promise<number | null> {
    const r = await this.runTmux(['list-clients', '-t', session, '-F', '#{client_activity}']);
    if (r.status !== 0) return null;
    return secondsSinceClientActivity(r.stdout, this.now());
  }

  /** False when someone kept typing for the whole wait window. */
  private async waitForTypingPause(session: string): Promise<boolean> {
    const deadline = this.now() + TYPING_MAX_WAIT_MS;
    for (;;) {
      const idle = await this.clientIdleSeconds(session);
      if (idle === null || idle >= TYPING_QUIET_S) return true;
      if (this.now() >= deadline) return false;
      await this.sleep(TYPING_POLL_MS);
    }
  }

  /**
   * Detect and dismiss TUI overlays (e.g. "Background tasks" panel) before sending input.
   * Overlays intercept keystrokes, causing messages to silently fail. Only a real
   * overlay counts: the prompt box is gone and a key-hint line offers "Esc to close"
   * (see prompt-guard.ts `detectOverlay`).
   */
  private async dismissOverlayIfPresent(session: string): Promise<void> {
    try {
      const paneContent = await this.captureForGuard(session);
      if (paneContent !== null && this.agentFor(session).terminal.detectOverlay(paneContent)) {
        console.log(`Overlay detected in session '${session}', sending Escape to dismiss`);
        await this.runTmux(['send-keys', '-t', session, 'Escape']);
        await this.sleep(OVERLAY_DISMISS_DELAY_MS);
      }
    } catch (err) {
      // Fail open — never block sending
      console.warn('Overlay detection failed, proceeding with send:', err);
    }
  }

  private async doSendInput(input: string, session: string, agent: AgentAdapter): Promise<boolean> {
    try {
      console.log(
        `Sending input to tmux session '${session}': ${input.substring(0, INPUT_LOG_PREVIEW_LENGTH)}...`
      );
      // The agent decides how text goes in (Claude: typed + Enter; Codex:
      // bracketed paste + Enter).
      if (!(await this.runSteps(session, agent.terminal.textKeys(input), 'text'))) return false;
      console.log(`Input sent successfully to tmux session '${session}'`);
      incrementTmuxOperations();
      return true;
    } catch (err) {
      console.error('Error sending input to tmux:', err);
      return false;
    }
  }

  /**
   * Execute a key plan against a pane. Stops at the first failed step.
   * `paste` = a named buffer pasted with bracketed-paste markers and deleted.
   */
  private async runSteps(session: string, steps: KeyStep[], what: string): Promise<boolean> {
    for (const step of steps) {
      if (step.type === 'key') {
        const r = await this.runTmux(['send-keys', '-t', session, step.key]);
        if (r.status !== 0) {
          console.error(`Failed to send key '${step.key}' (${what}):`, r.stderr);
          return false;
        }
      } else if (step.type === 'text') {
        // In chunks: one tmux command must fit in one IPC message (~16 KB).
        for (const args of literalTextCommands(session, step.text)) {
          const r = await this.runTmux(args);
          if (r.status !== 0) {
            console.error(`Failed to send text (${what}):`, r.stderr);
            return false;
          }
        }
      } else if (step.type === 'paste') {
        const buffer = `companion-${process.pid}-${++this.pasteSeq}`;
        // Text on stdin, not argv: no tmux command-size limit.
        const set = await this.runTmux(loadBufferArgs(buffer), step.text);
        if (set.status !== 0) {
          console.error(`Failed to stage paste (${what}):`, set.stderr);
          await this.runTmux(['delete-buffer', '-b', buffer]);
          return false;
        }
        const r = await this.runTmux(['paste-buffer', '-p', '-d', '-b', buffer, '-t', session]);
        if (r.status !== 0) {
          console.error(`Failed to paste (${what}):`, r.stderr);
          await this.runTmux(['delete-buffer', '-b', buffer]);
          return false;
        }
      } else {
        await this.sleep(step.ms);
      }
    }
    return true;
  }

  private escapeTmuxInput(input: string): string {
    // Escape special characters that tmux interprets
    // Replace backslashes first, then other special chars
    return input
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/'/g, "\\'")
      .replace(/\$/g, '\\$')
      .replace(/`/g, '\\`');
  }

  async checkSessionExists(sessionName?: string): Promise<boolean> {
    const session = sessionName || this.activeSession;
    const r = await this.runTmux(['has-session', '-t', session]);
    return r.status === 0;
  }

  async listSessions(): Promise<string[]> {
    const r = await this.runTmux(['list-sessions', '-F', '#{session_name}']);
    return r.status === 0 ? r.stdout.trim().split('\n').filter(Boolean) : [];
  }

  setActiveSession(sessionName: string): void {
    this.activeSession = sessionName;
  }

  getActiveSession(): string {
    return this.activeSession;
  }

  getDefaultSession(): string {
    return this.defaultSession;
  }

  /**
   * Send a choice selection via key sequences for interactive CLI prompts.
   *
   * Claude Code's AskUserQuestion picker renders NUMBERED options (1., 2., 3., ...).
   * Pressing the option's digit is far more robust than positional arrow walking
   * (no cumulative cursor drift), so this uses digit keys as the primary mechanism.
   * Behaviour verified against a live picker (Claude Code 2.1.x):
   *
   *   - Single-select: pressing the option's digit SELECTS and SUBMITS in one keypress.
   *   - Multi-select:  each option shows a [ ] checkbox; pressing its digit TOGGLES the
   *                    checkbox in place (cursor does not move, no submit). After toggling
   *                    all desired options, Right arrow opens a "Submit answers / Cancel"
   *                    review screen; pressing "1" confirms.
   *   - "Other":       the free-text choice ("Type something.") is rendered as the option
   *                    AFTER the real options, i.e. numbered (optionCount + 1). Pressing
   *                    that digit highlights it and enters inline text-edit mode WITHOUT
   *                    submitting; we then type the text and press Enter to submit.
   *
   * Arrow-key fallbacks are kept for the (not-expected-for-AskUserQuestion) case of
   * more than 9 options, where single digit keys can't address every row.
   *
   * A Claude AskUserQuestion box that agents/claude/auq-box.ts can read goes
   * to the step-by-step driver (agents/claude/auq-driver.ts) instead: it checks
   * the screen after every key and reports where the answer left the picker.
   */
  async sendChoice(
    selectedIndices: number[],
    optionCount: number,
    multiSelect: boolean,
    otherText: string | undefined,
    targetSession?: string,
    opts?: ChoiceSendOptions
  ): Promise<boolean> {
    const r = await this.sendChoiceDetailed(
      selectedIndices,
      optionCount,
      multiSelect,
      otherText,
      targetSession,
      opts
    );
    return r.ok;
  }

  /** sendChoice with the reason when it fails and, for an AskUserQuestion box, the outcome. */
  async sendChoiceDetailed(
    selectedIndices: number[],
    optionCount: number,
    multiSelect: boolean,
    otherText: string | undefined,
    targetSession?: string,
    opts?: ChoiceSendOptions
  ): Promise<ChoiceSendResult> {
    if (!(await this.holdOver(targetSession || this.activeSession)))
      return { ok: false, error: 'refused', message: refusalFor('switching').message };
    const previousLock = this.sendLock;
    let releaseLock: () => void;
    this.sendLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });

    try {
      await previousLock;

      const session = targetSession || this.activeSession;

      const checkResult = await this.runTmux(['has-session', '-t', session]);
      if (checkResult.status !== 0) {
        console.error(`Tmux session '${session}' not found`);
        return { ok: false, error: 'no_session', message: 'The session is not running.' };
      }

      const agent = this.agentFor(session);
      let { pane, box } = await this.lookAtBox(session, agent);
      if (pane !== null && !box && !agent.terminal.requiresLiveChoiceBox) {
        // An overlay (background tasks) may cover it.
        if (agent.terminal.detectOverlay(pane)) {
          await this.dismissOverlayIfPresent(session);
          ({ pane, box } = await this.lookAtBox(session, agent));
        }
      }
      // Someone is at the terminal: an answer given there this very moment may not be
      // in the transcript yet, and the next box may look the same.
      if (box && box.kind !== 'trust' && ((await this.clientIdleSeconds(session)) ?? 9) < 2) {
        await this.sleep(TERMINAL_ANSWER_SETTLE_MS);
        ({ pane, box } = await this.lookAtBox(session, agent));
      }
      // Caught in the middle of a repaint?
      for (let i = 0; box?.auq?.unreadable && i < AUQ_READ_RETRIES; i++) {
        await this.sleep(AUQ_VERIFY_DELAY_MS);
        ({ pane, box } = await this.lookAtBox(session, agent));
      }
      if (pane === null) {
        console.log(`Choice for '${session}' not sent: its screen could not be read`);
        return {
          ok: false,
          error: 'send_failed',
          message: 'Not answered: the terminal could not be read. Try again.',
        };
      }
      if (box && box.kind !== 'trust' && this.boxes.isSpent(session)) {
        console.log(`Choice for '${session}' not sent: the box on screen already got an answer`);
        return {
          ok: false,
          error: 'prompt_gone',
          message: 'Not answered: this prompt already got an answer. Wait for what comes next.',
        };
      }
      if (opts?.expectSignature) {
        opts = box?.auq
          ? { ...opts, expectAuq: opts.expectSignature }
          : { ...opts, expectBox: opts.expectSignature };
      }
      const trustBox = box?.kind === 'trust' ? box : null;
      if (trustBox && !opts?.answerTrust) {
        console.log(`Choice for '${session}' not sent: only the user answers the trust prompt`);
        return { ok: false, error: 'refused', message: 'Only the user answers the trust prompt.' };
      }
      if (opts?.promptKind === 'trust' && !trustBox) {
        console.log(`Choice for '${session}' not sent: the trust prompt is gone`);
        return { ok: false, error: 'prompt_gone', message: 'The prompt is no longer on screen.' };
      }
      if (box?.approval?.unreadable) {
        console.log(`Choice for '${session}' not sent: the box on screen cannot be read`);
        return {
          ok: false,
          error: 'refused',
          message: box.textField
            ? 'Not answered: a text field is open in the prompt, a choice would be typed into it. Finish it in the terminal.'
            : 'The prompt could not be read. Open the terminal to answer it.',
        };
      }
      if (box?.approval?.hiddenLines && !opts?.answerTrust && !opts?.partlyHidden) {
        console.log(`Choice for '${session}' not sent: the top of the box is not on screen`);
        return {
          ok: false,
          error: 'refused',
          message:
            'The top of this prompt does not fit the terminal: only the user answers it, in the app or the terminal.',
        };
      }
      if (box?.autoMode || opts?.expectBox) {
        const byUser = !!opts?.answerTrust && !!opts.expectBox;
        const same =
          (byUser || !box?.autoMode) &&
          !!opts?.expectBox &&
          box?.autoMode?.kind !== 'unknown' &&
          normalizeChoice(box)?.signature === opts.expectBox;
        if (!same || (box?.autoMode?.secondsLeft ?? Infinity) < MIN_SECONDS_LEFT) {
          console.log(
            `Choice for '${session}' not sent: ${box?.autoMode ? 'only the user answers this auto-mode confirmation, while it is up' : 'the box it answers is gone'}`
          );
          return box?.autoMode &&
            !byUser &&
            (!opts?.expectBox || boxSignature(box) === opts.expectBox)
            ? {
                ok: false,
                error: 'refused',
                message: 'Only the user answers this confirmation, in the app or the terminal.',
              }
            : {
                ok: false,
                error: 'prompt_gone',
                message: 'The prompt is no longer on screen.',
              };
        }
      }
      if (box?.auq && !trustBox) {
        if (opts?.expectAuq && !box.auq.unreadable && boxSignature(box) !== opts.expectAuq) {
          console.log(`Choice for '${session}' not sent: another question is up`);
          return {
            ok: false,
            error: 'prompt_gone',
            message: 'Another question is on screen now. Nothing was pressed.',
          };
        }
        return this.driveAuq(session, agent, box, {
          selectedIndices,
          ...(otherText !== undefined ? { otherText } : {}),
          ...(opts?.navigate ? { navigate: opts.navigate } : {}),
          ...(opts?.submit ? { submit: true } : {}),
          ...(opts?.expectAuq ? { expect: boxSignature({ ...box, appearance: undefined })! } : {}),
        });
      }
      if (opts?.expectAuq) {
        // Its digits would be typed into the prompt box.
        console.log(`Choice for '${session}' not sent: the question is gone`);
        return { ok: false, error: 'prompt_gone', message: 'The question is no longer on screen.' };
      }
      if (opts?.navigate) {
        console.log(`Choice for '${session}' not sent: no question box to move in`);
        return { ok: false, error: 'prompt_gone', message: 'The question is no longer on screen.' };
      }
      // A digit sent to a bare prompt would be typed into it (and Codex's Esc would
      // interrupt), so answer only a box that is on screen now.
      if (!box) {
        console.log(
          `Choice for '${session}' not sent: no ${agent.displayName} choice box on screen`
        );
        return { ok: false, error: 'prompt_gone', message: 'The prompt is no longer on screen.' };
      }
      if (!trustBox) {
        const bad = this.cannotTake(agent, box, selectedIndices, multiSelect, otherText);
        if (bad) {
          console.log(`Choice for '${session}' not sent: ${bad}`);
          return { ok: false, error: 'unsupported', message: `Not answered: ${bad}` };
        }
      }

      let sent = await this.doSendChoice(
        selectedIndices,
        optionCount,
        multiSelect,
        otherText,
        session,
        agent,
        !!trustBox,
        trustBox?.trustLayout
      );
      if (sent && trustBox) sent = await this.trustPromptLeft(session, agent, trustBox.question);
      const after = sent && !trustBox ? await this.boxLeft(session, agent, box) : 'left';
      if (!trustBox) this.boxes.renew(session);
      if (after !== 'left') {
        this.notifyAfterChoice(session);
        return after === 'field'
          ? {
              ok: false,
              error: 'choice_not_applied',
              message:
                'Not answered: a text field opened in the prompt instead. Finish it in the terminal.',
            }
          : { ok: false, error: 'choice_unclear', message: UNCLEAR_CHOICE_MESSAGE };
      }
      if (sent) this.notifyAfterChoice(session);
      return sent
        ? { ok: true }
        : { ok: false, error: 'send_failed', message: 'Failed to send choice to session' };
    } finally {
      releaseLock!();
    }
  }

  /** Why this box (no AskUserQuestion) cannot take the answer, or null. */
  private cannotTake(
    agent: AgentAdapter,
    box: TerminalChoicePrompt,
    selectedIndices: number[],
    multiSelect: boolean,
    otherText: string | undefined
  ): string | null {
    if (otherText !== undefined) {
      // Codex takes feedback instead of an approval (Esc, then the text). On Claude's
      // boxes the text would be keys, and its Enter picks the highlighted "Yes".
      return agent.terminal.requiresLiveChoiceBox
        ? null
        : 'this prompt takes no text. Pick one of its choices.';
    }
    const ok = selectedIndices.every(
      (i) => Number.isInteger(i) && i >= 0 && i < box.options.length
    );
    if (!ok || (!multiSelect && selectedIndices.length !== 1))
      return 'that is not one of the choices in the terminal.';
    return null;
  }

  private notifyAfterChoice(session: string): void {
    if (!this.afterChoice) return;
    try {
      this.afterChoice(session);
    } catch {
      // an observer never fails a send
    }
  }

  /** Answer a Claude AskUserQuestion box step by step (see auq-driver.ts). */
  private async driveAuq(
    session: string,
    agent: AgentAdapter,
    box: TerminalChoicePrompt,
    answer: AuqAnswer
  ): Promise<ChoiceSendResult> {
    const r = await driveClaudeAuq(
      {
        capture: async () => (await this.lookAtBox(session, agent)).pane,
        send: (steps) => {
          this.boxes.pressed(session, true);
          return this.runSteps(session, steps, 'choice');
        },
        sleep: (ms) => this.sleep(ms),
        replaced: () => this.boxes.isReplaced(session, box),
      },
      answer
    );
    this.boxes.renew(session);
    console.log(
      `[AUQ] ${agent.displayName} '${session}': ${JSON.stringify(answer).slice(0, 200)} -> ${r.trace.join(' | ')}`
    );
    if (!r.ok) return { ok: false, error: r.error ?? 'send_failed', message: r.message };
    incrementTmuxOperations();
    this.notifyAfterChoice(session);
    return { ok: true, ...(r.outcome ? { outcome: r.outcome } : {}) };
  }

  /** The box on screen now, with the id of this very appearance. */
  private async lookAtBox(
    session: string,
    agent: AgentAdapter
  ): Promise<{ pane: string | null; box: TerminalChoicePrompt | null }> {
    const pane = await this.captureForGuard(session);
    if (pane === null) return { pane, box: null };
    const box = agent.terminal.detectActiveChoicePrompt(pane);
    return { pane, box: this.boxes.observe(session, box, pane) };
  }

  /**
   * What became of the box answered: gone or replaced by another one ('left', also when
   * that looks the same), a text field opened in it, or nobody can tell. An unreadable
   * screen proves nothing, and nothing is ever pressed again.
   */
  private async boxLeft(
    session: string,
    agent: AgentAdapter,
    was: TerminalChoicePrompt
  ): Promise<'left' | 'field' | 'unclear'> {
    let field = false;
    for (let i = 0; i < BOX_VERIFY_POLLS; i++) {
      if (i > 0) await this.sleep(BOX_VERIFY_DELAY_MS);
      const { pane, box } = await this.lookAtBox(session, agent);
      if (pane === null) continue;
      // Another box never comes with a field open: it is this one, whose rows it changed.
      field = !!box?.textField;
      if (field) continue;
      if (!box || box.kind === 'trust' || box.appearance?.id !== was.appearance?.id) return 'left';
    }
    console.warn(`The prompt in '${session}' looks the same after the answer`);
    return field ? 'field' : 'unclear';
  }

  /**
   * Text from the app's terminal view: typed as it is, then Enter. With a box up
   * Enter would pick the highlighted row ("Yes"), so then only this goes through:
   *  - nothing (Enter itself: the user sees which row is highlighted);
   *  - the number of a row on screen, as that one key, without Enter;
   *  - any text while the free-text row of a question, or the plan's "Tell Claude
   *    what to change", is open: that is where it goes, and it approves nothing.
   * Refused with another field open ("tab", or the pattern of "don't ask again for"):
   * Enter would send that "Yes" with the text.
   */
  async sendTerminalTextDetailed(text: string, session: string): Promise<SendInputResult> {
    if (!(await this.holdOver(session))) return { ok: false, ...refusalFor('switching') };
    const previousLock = this.sendLock;
    let releaseLock: () => void;
    this.sendLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const failed: SendInputResult = {
      ok: false,
      reason: 'tmux_error',
      code: 'send_failed',
      message: 'Not sent: the terminal did not take it.',
    };
    const refuse = (message: string): SendInputResult => {
      console.log(`Terminal text to '${session}' refused: a prompt is on screen`);
      return { ok: false, reason: 'choice', code: 'prompt_waiting', message };
    };
    const enter: KeyStep[] = [{ type: 'key', key: 'Enter' }];
    const run = async (steps: KeyStep[]): Promise<SendInputResult> =>
      (await this.runSteps(session, steps, 'terminal text')) ? { ok: true } : failed;
    try {
      await previousLock;
      if (text === '') {
        this.boxes.pressed(session, false);
        return await run(enter);
      }
      const agent = this.agentFor(session);
      const pane = await this.captureForGuard(session);
      if (pane === null)
        return { ...failed, message: 'Not sent: the terminal could not be read. Try again.' };
      let box = agent.terminal.detectActiveChoicePrompt(pane);
      if (box && (await this.isOtherProgramsMenu(session, box))) box = null;
      if (box) {
        const numbers = box.trustLayout?.numbered === false ? [] : rowNumbers(pane);
        if (box.textField === 'amend')
          return refuse(
            'Not sent: a text field is open in the prompt, and Enter would send that answer with your text. Press Esc to leave it, or finish it at the computer.'
          );
        if (!takesText(box)) {
          if (numbers.includes(text)) {
            this.boxes.pressed(session, false);
            return await run([{ type: 'key', key: text }]);
          }
          return refuse(
            numbers.length
              ? `Not sent: the terminal shows a prompt, and Enter after your text would pick its highlighted row. Send only a number on screen (${numbers.join(', ')}), or use the arrow keys and Enter.`
              : 'Not sent: the terminal shows a prompt, and Enter after your text would pick its highlighted row. Use the arrow keys and Enter.'
          );
        }
      }
      if (!(await this.runSteps(session, [{ type: 'text', text }], 'terminal text'))) return failed;
      // What Enter would reach may have changed while it was typed.
      const now = await this.captureForGuard(session);
      const box2 = now === null ? null : agent.terminal.detectActiveChoicePrompt(now);
      const foreign = !box && !!box2 && (await this.isOtherProgramsMenu(session, box2));
      if (
        now === null ||
        (box ? !takesText(box2) : !foreign && (box2 || this.blockingBox(agent, now)))
      )
        return refuse(
          'Typed but not entered: the prompt in the terminal changed. Look there, then press Enter yourself.'
        );
      this.boxes.pressed(session, false);
      return await run(enter);
    } finally {
      releaseLock!();
    }
  }

  /**
   * A numbered menu that is none of Claude's or Codex's own boxes, in a pane where
   * neither runs (a script, gh, npm). With any doubt it is theirs.
   */
  private async isOtherProgramsMenu(session: string, box: TerminalChoicePrompt): Promise<boolean> {
    if (box.kind === 'trust' || box.approval || box.auq || box.autoMode || box.textField)
      return false;
    const r = await this.runTmux(['display-message', '-p', '-t', session, '#{pane_pid}']);
    const pid = r.status === 0 ? Number(r.stdout.trim()) : 0;
    if (!Number.isInteger(pid) || pid <= 1) return false;
    try {
      for (const id of listAgentIds())
        if (await getAgentAdapter(id).transcript.findAgentPid(pid)) return false;
      return true;
    } catch {
      return false;
    }
  }

  /** The prompt answered must really leave the screen, or the user is told it failed. */
  private async trustPromptLeft(
    session: string,
    agent: AgentAdapter,
    question: string
  ): Promise<boolean> {
    for (let i = 0; i < TRUST_VERIFY_POLLS; i++) {
      const pane = await this.captureForGuard(session);
      if (pane === null) return true; // the agent exited ("No")
      const box = agent.terminal.detectActiveChoicePrompt(pane);
      if (box?.kind !== 'trust' || box.question !== question) return true;
      await this.sleep(TRUST_VERIFY_DELAY_MS);
    }
    console.warn(`Trust prompt in '${session}' is still on screen after the answer`);
    return false;
  }

  private async doSendChoice(
    selectedIndices: number[],
    optionCount: number,
    multiSelect: boolean,
    otherText: string | undefined,
    session: string,
    agent: AgentAdapter,
    trust = false,
    trustLayout?: TrustLayout
  ): Promise<boolean> {
    try {
      // The agent decides the keys (Claude: digits, arrows, Right + "1" to submit;
      // Codex: the option's digit, or Esc + a pasted message for feedback).
      const plan = agent.terminal.choiceKeys({
        selectedIndices,
        optionCount,
        multiSelect,
        otherText,
        ...(trust ? { trust, ...(trustLayout ? { trustLayout } : {}) } : {}),
      });
      console.log(`Sending ${plan.description} to '${session}'`);
      for (const w of plan.warnings) console.warn(w);
      if (plan.steps.length === 0) return false;

      if (!trust) this.boxes.pressed(session, true);
      if (!(await this.runSteps(session, plan.steps, 'choice'))) return false;

      await this.sleep(POST_CHOICE_DELAY_MS);
      console.log(`Choice sent successfully to tmux session '${session}'`);
      incrementTmuxOperations();
      return true;
    } catch (err) {
      console.error('Error sending choice to tmux:', err);
      return false;
    }
  }

  /**
   * Interrupt the running turn: the agent's interrupt keys (Claude: Ctrl+C;
   * Codex: Esc, since its Ctrl+C quits an idle session).
   */
  async cancelInput(targetSession?: string): Promise<boolean> {
    return (await this.cancelInputDetailed(targetSession)).ok;
  }

  /** cancelInput with the reason when nothing was stopped. */
  async cancelInputDetailed(
    targetSession?: string
  ): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
    const session = targetSession || this.activeSession;
    const checkResult = await this.runTmux(['has-session', '-t', session]);
    if (checkResult.status !== 0)
      return {
        ok: false,
        code: 'tmux_session_not_found',
        message: 'Not stopped: the session is not running.',
      };
    const agent = this.agentFor(session);
    const refusal = await this.unreadableBoxRefusal(session, agent);
    if (refusal) {
      console.log(`Interrupt of '${session}' not sent: ${refusal.message}`);
      return { ok: false, code: refusal.code, message: refusal.message };
    }
    await this.dismissOverlayIfPresent(session);
    this.boxes.pressed(session, false);
    return (await this.runSteps(session, agent.terminal.interruptKeys(), 'interrupt'))
      ? { ok: true }
      : { ok: false, code: 'send_failed', message: 'Not stopped: the key could not be sent.' };
  }

  /**
   * Capture the current content of a tmux pane
   */
  async capturePaneContent(
    targetSession?: string,
    lines = DEFAULT_PANE_CAPTURE_LINES
  ): Promise<string> {
    const session = targetSession || this.activeSession;
    const result = await this.runTmux(['capture-pane', '-t', session, '-p', '-S', `-${lines}`]);
    if (result.status !== 0) return '';
    return result.stdout.trim();
  }

  /**
   * Capture the tmux pane content (last 30 lines by default).
   * Returns the captured text, or empty string on error.
   */
  async captureTmuxPane(
    targetSession?: string,
    lines = 30,
    /** ansi: keep colours (`-e`): the AskUserQuestion reader tells the active tab by them. */
    opts?: { ansi?: boolean }
  ): Promise<string> {
    try {
      const session = targetSession || this.activeSession;
      const at = this.now();
      const result = await this.runTmux([
        'capture-pane',
        '-t',
        session,
        '-p',
        ...(opts?.ansi ? ['-e'] : []),
        '-S',
        `-${lines}`,
      ]);
      if (result.status !== 0) {
        return '';
      }
      // The first line keeps its indentation: a box is read by columns.
      const text = result.stdout.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
      this.boxes.captured(session, text, at);
      return text;
    } catch (err) {
      return '';
    }
  }

  /**
   * The visible screen (no scrollback, colours kept) with the pane's size, read in one
   * tmux call. Null when it cannot be read. Only reads.
   */
  async captureScreen(
    session: string
  ): Promise<{ width: number; height: number; text: string } | null> {
    try {
      const r = await this.runTmux([
        'display-message',
        '-p',
        '-t',
        session,
        '#{pane_width} #{pane_height}',
        ';',
        'capture-pane',
        '-t',
        session,
        '-p',
        '-e',
      ]);
      const m = r.status === 0 ? /^(\d+) (\d+)\n/.exec(r.stdout) : null;
      return m
        ? { width: Number(m[1]), height: Number(m[2]), text: r.stdout.slice(m[0].length) }
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Send a single keypress to tmux (no Enter).
   * Used for feedback prompts that auto-submit after a keypress.
   */
  async sendKeypress(key: string, targetSession?: string): Promise<void> {
    try {
      const session = targetSession || this.activeSession;
      if (!(await this.holdOver(session))) return;
      await this.runTmux(['send-keys', '-t', session, key]);
    } catch {
      // Silent fail — don't crash if tmux isn't available
    }
  }

  // Deprecated - use setActiveSession
  setSession(sessionName: string): void {
    this.activeSession = sessionName;
  }

  // Deprecated - use getActiveSession
  getSession(): string {
    return this.activeSession;
  }
}
