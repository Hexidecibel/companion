/**
 * "Describe it": a sentence becomes up to three themes through Herald's brain.
 *
 * It spends the user's money on behalf of any signed-in client, hence: a length
 * limit, one request at a time, 20 calls an hour, 30 seconds with a real abort,
 * and Herald's budget (checked and counted in HeraldService.ask, also for calls
 * that fail). The description is never logged.
 */
import { LlmError } from '../herald/llm/provider';
import { HeraldAskError, type HeraldService } from '../herald/service';
import {
  MAX_THEME_AVOID,
  MAX_THEME_PROMPT,
  type ThemeErrorCode,
  type ThemeGenerateRequest,
  type ThemeGenerateResponse,
  type ThemeMakerStatus,
} from './protocol';
import { readThemes, themeMessage, THEME_MAX_TOKENS, THEME_SYSTEM } from './prompt';
import { validateSpec, type ThemeSpec } from './spec';

export const THEME_TIMEOUT_MS = 30_000;
/** How long a call that was broken off but did not end keeps the next one out. */
const THEME_HOLD_MS = 120_000;
export const THEME_CALLS_PER_HOUR = 20;
const HOUR = 3_600_000;

const TEXT: Record<ThemeErrorCode, string> = {
  off: 'Herald is switched off on this server, and it makes the themes.',
  no_provider: 'Herald has no AI provider on this server yet. Add one in its settings.',
  budget: "This month's Herald budget is used up.",
  offline: 'The AI provider cannot be reached right now.',
  empty: 'Write a few words first.',
  too_long: `Please keep it under ${MAX_THEME_PROMPT} characters.`,
  busy: 'This server is already making themes. Try again in a moment.',
  rate_limited: 'That was a lot of themes for one hour.',
  timeout: 'The AI took too long. Try again.',
  cancelled: 'Stopped.',
  refused: 'The AI did not want to make a theme from that. Try other words.',
  bad_answer: 'The AI gave no usable theme this time. Try again, or use other words.',
  failed: 'Something went wrong while making themes.',
};

export class ThemeError extends Error {
  constructor(
    readonly code: ThemeErrorCode,
    readonly retryAfterMs?: number
  ) {
    super(TEXT[code]);
    this.name = 'ThemeError';
  }
}

export type ThemeBrain = Pick<HeraldService, 'ask' | 'askStatus'>;

export interface ThemeServiceDeps {
  brain: ThemeBrain | null;
  now?: () => number;
  random?: () => number;
  timeoutMs?: number;
  holdMs?: number;
}

export class ThemeService {
  private calls: number[] = [];
  /** A paid call whose provider has not let go of it yet, and until when that keeps others out. */
  private open: { done: Promise<void>; until: number } | null = null;
  private running: { owner: string; ctrl: AbortController } | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: ThemeServiceDeps) {
    this.now = deps.now ?? Date.now;
  }

  status(): ThemeMakerStatus {
    const s = this.deps.brain?.askStatus();
    if (!s) return { available: false, code: 'off', message: TEXT.off };
    const where = { provider: s.provider, model: s.model };
    const code = s.reason;
    return code
      ? { available: false, code, message: TEXT[code], ...where }
      : { available: true, ...where };
  }

  /** `owner`: the client; only it can cancel. Throws ThemeError. */
  async generate(
    raw: Partial<ThemeGenerateRequest> | null | undefined,
    owner: string
  ): Promise<ThemeGenerateResponse> {
    const given = typeof raw?.prompt === 'string' ? raw.prompt : '';
    // Checked before any other work on it.
    if (given.length > MAX_THEME_PROMPT * 2) throw new ThemeError('too_long');
    const prompt = given
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\u2800\u3164\u115F\u1160\uFFA0]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!prompt) throw new ThemeError('empty');
    if (prompt.length > MAX_THEME_PROMPT) throw new ThemeError('too_long');
    const base = validateSpec(raw?.base);
    const avoid = (Array.isArray(raw?.avoid) ? raw.avoid.slice(0, MAX_THEME_AVOID) : [])
      .map(validateSpec)
      .filter((s): s is ThemeSpec => s !== null);
    const status = this.status();
    if (!status.available) throw new ThemeError(status.code ?? 'failed');
    if (this.running || (this.open && this.now() < this.open.until)) throw new ThemeError('busy');

    const ctrl = new AbortController();
    const run = { owner, ctrl };
    this.running = run;
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      ctrl.abort();
    }, this.deps.timeoutMs ?? THEME_TIMEOUT_MS);
    const started = this.now();
    try {
      const text = themeMessage(prompt, base, avoid);
      for (let attempt = 0; attempt < 2; attempt++) {
        // The second one only for an answer that cannot be used at all.
        if (attempt && !this.hasCall()) break;
        const res = await this.call(text, ctrl.signal);
        const themes = readThemes(res.text, this.deps.random);
        if (themes.length) {
          console.log(
            `Theme: ${themes.length} made in ${this.now() - started} ms${attempt ? ' (second try)' : ''}`
          );
          return { themes };
        }
        if (res.stopReason === 'refusal') throw new ThemeError('refused');
      }
      throw new ThemeError('bad_answer');
    } catch (err) {
      const e = this.explain(err, ctrl.signal.aborted, late);
      console.log(`Theme: none made (${e.code}) after ${this.now() - started} ms`);
      throw e;
    } finally {
      clearTimeout(timer);
      // A provider that listens ends within this moment; one that does not keeps the place (see call).
      if (this.open) await Promise.race([this.open.done, new Promise((r) => setTimeout(r, 50))]);
      if (this.running === run) this.running = null;
    }
  }

  cancel(owner: string): void {
    if (this.running?.owner === owner) this.running.ctrl.abort();
  }

  private hasCall(): boolean {
    const from = this.now() - HOUR;
    this.calls = this.calls.filter((t) => t > from);
    return this.calls.length < THEME_CALLS_PER_HOUR;
  }

  /** One paid call. Answers the moment it is aborted, whatever the provider does. */
  private async call(text: string, signal: AbortSignal) {
    if (!this.hasCall()) throw new ThemeError('rate_limited', this.calls[0] + HOUR - this.now());
    this.calls.push(this.now());
    let stop: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      stop = () => reject(new LlmError('aborted', 'aborted'));
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
    });
    const asked = this.deps.brain!.ask({
      system: THEME_SYSTEM,
      text,
      maxTokens: THEME_MAX_TOKENS,
      signal,
    });
    // Broken off is not ended: a provider that ignores the abort may still be working, and charging.
    const open = {
      done: asked.then(
        () => {},
        () => {}
      ),
      until: Infinity,
    };
    this.open = open;
    void open.done.then(() => {
      if (this.open === open) this.open = null;
    });
    try {
      return await Promise.race([asked, aborted]);
    } finally {
      signal.removeEventListener('abort', stop!);
      open.until = this.now() + (this.deps.holdMs ?? THEME_HOLD_MS);
    }
  }

  /** Provider errors may carry addresses or parts of the request: only their kind goes on. */
  private explain(err: unknown, aborted: boolean, late: boolean): ThemeError {
    if (err instanceof ThemeError) return err;
    if (aborted) return new ThemeError(late ? 'timeout' : 'cancelled');
    if (err instanceof HeraldAskError) return new ThemeError(err.reason);
    if (err instanceof LlmError)
      return new ThemeError(err.code === 'timeout' ? 'timeout' : 'offline');
    return new ThemeError('failed');
  }
}
