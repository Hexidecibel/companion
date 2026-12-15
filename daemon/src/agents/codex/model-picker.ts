/**
 * Switching model + reasoning effort on an OPEN Codex chat (per chat).
 *
 * Live findings (Codex 0.175.0 and 0.177.4, 2026-12-14; fixtures
 * `fixtures/codex/live-017x-model-picker-*`):
 *
 * - Inline `/model <slug> --reasoning=<level>` switches at once and answers
 *   `• Model changed to <slug> <level> for this session only`. `/model <slug>`
 *   alone takes the model's default level; `/model --reasoning=<level>` keeps
 *   the model. Nothing is written to config.toml.
 * - Errors are one `■` line: `Model 'x' is unavailable. Use /model to see
 *   available models.`, `Reasoning level 'ultra' is unavailable for gpt-6-luna.
 *   Available: ...`, `Unexpected argument 'high'. Use '--reasoning=<level>' or
 *   '--speed=<tier>'.` (a bare level is not accepted).
 * - The menu (`/model` + Enter): "Select Model and Effort" (numbered rows,
 *   cursor `›` starts on the current one, `(current)`, scroll arrows, Down
 *   wraps; "enter select · esc back"), then "Select Reasoning Level for
 *   <Display>" whose footer is "enter default · s session · esc back":
 *   Enter SAVES `model` + `model_reasoning_effort` at the top of config.toml
 *   (a new default for every session), `s` applies to this session only.
 *   "More reasoning…" opens "Advanced Reasoning" (Max / Ultra). Esc steps
 *   back one screen, a second Esc closes the menu.
 * - While a turn runs, the inline command is accepted too and applies to the
 *   next turn (the rollout gets `thread_settings_applied` right away, the
 *   next `turn_context` carries the new model). Companion still switches only
 *   when idle (same rule as Claude).
 *
 * So the switch types the inline command (one step, explicit result text,
 * session-only by construction) instead of driving the menu, and the menu
 * parser is used to refuse while the user has the menu open in the terminal
 * and to back out (Esc) if the menu ever shows up after the command.
 */
import { stripAnsi } from '../../prompt-guard';
import { isValidEffort, isValidModelId } from '../../model/catalog';
import { parseCodexStatusLine } from './model-footer';

export type CodexPickerScreen = 'model' | 'reasoning' | 'advanced';

export interface CodexPickerRow {
  number: number;
  label: string;
  current?: boolean;
  /** "(default)" level of the model. */
  isDefault?: boolean;
  /** "More reasoning…" (opens the Advanced Reasoning screen). */
  more?: boolean;
}

export interface CodexModelPicker {
  screen: CodexPickerScreen;
  /** Reasoning screen: the model's display name. */
  forModel?: string;
  rows: CodexPickerRow[];
  /** Row number under the cursor. */
  cursor?: number;
  /** Rows hidden above / below (scroll arrows). */
  scrolledAbove: boolean;
  scrolledBelow: boolean;
  /** The footer offers "s session" (this screen can apply to the session only). */
  sessionKey: boolean;
}

const TITLE_MODEL_RE = /^Select Model and Effort$/;
const TITLE_REASONING_RE = /^Select Reasoning Level for (.+)$/;
const TITLE_ADVANCED_RE = /^Advanced Reasoning$/;
const PICKER_FOOTER_RE = /^enter (?:select|default)\b.*\besc back$/;
const ROW_RE = /^(›\s*)?(\d{1,2})\.\s+(.+?)(?:\s{2,}\S.*)?$/;

/** The /model menu at the bottom of a Codex pane (ANSI or plain), or null. */
export function parseCodexModelPicker(pane: string): CodexModelPicker | null {
  const lines = stripAnsi(pane || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''));
  let end = lines.length - 1;
  while (end >= 0 && lines[end].trim() === '') end--;
  if (end < 0) return null;
  const footer = lines[end].trim();
  if (!PICKER_FOOTER_RE.test(footer)) return null;
  let screen: CodexPickerScreen | null = null;
  let forModel: string | undefined;
  let title = -1;
  for (let i = end - 1; i >= 0 && end - i <= 30; i--) {
    const t = lines[i].trim();
    if (TITLE_MODEL_RE.test(t)) screen = 'model';
    else if (TITLE_ADVANCED_RE.test(t)) screen = 'advanced';
    else {
      const m = TITLE_REASONING_RE.exec(t);
      if (m) {
        screen = 'reasoning';
        forModel = m[1].trim();
      }
    }
    if (screen) {
      title = i;
      break;
    }
  }
  if (!screen) return null;
  const rows: CodexPickerRow[] = [];
  let cursor: number | undefined;
  let scrolledAbove = false;
  let scrolledBelow = false;
  for (let i = title + 1; i < end; i++) {
    const t = lines[i].trim();
    if (t === '↑') scrolledAbove = true;
    else if (t === '↓') scrolledBelow = true;
    const m = ROW_RE.exec(t);
    if (!m) continue;
    let label = m[3].trim();
    const row: CodexPickerRow = { number: Number(m[2]), label };
    for (;;) {
      const mk = /\s*\((current|default)\)$/.exec(label);
      if (!mk) break;
      if (mk[1] === 'current') row.current = true;
      else row.isDefault = true;
      label = label.slice(0, mk.index).trim();
    }
    row.label = label;
    if (/^More reasoning/.test(label)) row.more = true;
    if (m[1]) cursor = row.number;
    rows.push(row);
  }
  if (rows.length === 0) return null;
  return {
    screen,
    ...(forModel ? { forModel } : {}),
    rows,
    ...(cursor !== undefined ? { cursor } : {}),
    scrolledAbove,
    scrolledBelow,
    sessionKey: /\bs session\b/.test(footer),
  };
}

// ---------------------------------------------------------------------------
// Inline command + its result lines

/** `/model <slug> --reasoning=<level>` (either part optional), or null when invalid. */
export function codexModelCommand(want: { model?: string; effort?: string }): string | null {
  const parts = ['/model'];
  if (want.model !== undefined) {
    if (!isValidModelId(want.model)) return null;
    parts.push(want.model);
  }
  if (want.effort !== undefined) {
    if (!isValidEffort(want.effort) || want.effort === 'auto') return null;
    parts.push(`--reasoning=${want.effort}`);
  }
  return parts.length > 1 ? parts.join(' ') : null;
}

export type CodexModelResultLine =
  | { kind: 'changed'; model: string; effort?: string; sessionOnly: boolean; text: string }
  | { kind: 'error'; text: string };

const CHANGED_RE = /^• Model changed to (\S+)(?: (\S+))?( for this session only)?$/;
const ERROR_RE = /^■ (.+)$/;

/** Every "Model changed" / "■" line on the pane, oldest first (wrapped errors joined). */
export function codexModelResults(pane: string): CodexModelResultLine[] {
  const lines = stripAnsi(pane || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''));
  const out: CodexModelResultLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i];
    const c = CHANGED_RE.exec(t);
    if (c) {
      out.push({
        kind: 'changed',
        model: c[1],
        ...(c[2] ? { effort: c[2] } : {}),
        sessionOnly: !!c[3],
        text: t.slice(2),
      });
      continue;
    }
    const e = ERROR_RE.exec(t);
    if (e) {
      let text = e[1].trim();
      // A narrow pane wraps the error; continuation lines are indented.
      while (
        i + 1 < lines.length &&
        /^ {2}\S/.test(lines[i + 1]) &&
        !/^ {2}[•■›]/.test(lines[i + 1])
      ) {
        text += ` ${lines[++i].trim()}`;
      }
      out.push({ kind: 'error', text });
    }
  }
  return out;
}

/** The result line(s) that appeared since `before` (newest last); empty = none yet. */
export function newCodexModelResults(
  before: CodexModelResultLine[],
  after: CodexModelResultLine[]
): CodexModelResultLine[] {
  if (after.length > before.length) return after.slice(before.length);
  const a = after[after.length - 1];
  const b = before[before.length - 1];
  // Same count but a different last line: older lines scrolled off the capture.
  if (a && (!b || a.text !== b.text)) return [a];
  return [];
}

// ---------------------------------------------------------------------------
// Driver

export interface CodexModelWant {
  model?: string;
  effort?: string;
  /** Display name of `model` (footer check). */
  label?: string;
}

export interface CodexModelIO {
  /** Fresh capture (ANSI kept), null when the pane cannot be read. */
  capture(): Promise<string | null>;
  /** Type the command into the composer and submit it (InputInjector guards apply). */
  send(text: string): Promise<{ ok: boolean; reason?: string; message?: string }>;
  pressKey(key: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  /** The rollout shows the wanted settings since the command was sent (thread_settings_applied). */
  transcriptConfirms?(): boolean;
}

export type CodexModelError =
  /** The /model menu is open in the terminal (the user is in it). */
  | 'picker_open'
  /** The injector refused the text (draft, typing, a box on screen ...). */
  | 'send_refused'
  /** Codex answered with an error line. */
  | 'rejected'
  /** The menu opened instead of switching; backed out with Esc. */
  | 'picker_opened'
  | 'not_verified'
  | 'no_pane';

export interface CodexModelResult {
  ok: boolean;
  /** Applied model slug / effort as Codex reported them. */
  model?: string;
  effort?: string;
  error?: CodexModelError;
  /** send_refused: the injector's reason. */
  sendReason?: string;
  /** Codex's own text (errors) or an explanation. */
  message?: string;
  trace: string[];
}

export const CODEX_MODEL_VERIFY_POLL_MS = 250;
export const CODEX_MODEL_VERIFY_TIMEOUT_MS = 6000;
const ESC_DELAY_MS = 300;

function matches(want: CodexModelWant, got: { model?: string; effort?: string }): boolean {
  if (want.model && got.model !== want.model) return false;
  if (want.effort && got.effort !== want.effort) return false;
  return true;
}

/** The footer already shows every wanted field (display name + effort). */
function footerMatches(pane: string, want: CodexModelWant): boolean {
  const f = parseCodexStatusLine(pane);
  if (!f) return false;
  if (want.model && (!want.label || f.label !== want.label)) return false;
  if (want.effort && f.effort !== want.effort) return false;
  return !!(want.model || want.effort);
}

/**
 * Switch the open Codex chat: refuse while the menu is open, type the inline
 * command, then watch the pane for Codex's answer (or the rollout / footer).
 * Esc backs out if the menu shows up instead.
 */
export async function switchCodexModel(
  io: CodexModelIO,
  want: CodexModelWant,
  opts: { pane?: string; timeoutMs?: number } = {}
): Promise<CodexModelResult> {
  const trace: string[] = [];
  const fail = (error: CodexModelError, message: string, extra: Partial<CodexModelResult> = {}) => {
    trace.push(`fail ${error}: ${message}`);
    return { ok: false, error, message, trace, ...extra };
  };
  const command = codexModelCommand(want);
  if (!command) return fail('rejected', 'Invalid model or effort');
  const pre = opts.pane ?? (await io.capture());
  if (pre === null) return fail('no_pane', 'Could not read the session.');
  if (parseCodexModelPicker(pre)) {
    return fail(
      'picker_open',
      'The /model menu is open in the terminal. Close it (Esc) or pick there.'
    );
  }
  const before = codexModelResults(pre);
  trace.push(`send ${command}`);
  const sent = await io.send(command);
  if (!sent.ok) {
    return fail('send_refused', sent.message ?? 'Not sent', { sendReason: sent.reason });
  }
  const timeout = opts.timeoutMs ?? CODEX_MODEL_VERIFY_TIMEOUT_MS;
  let footerHit = 0;
  for (let waited = 0; waited <= timeout; waited += CODEX_MODEL_VERIFY_POLL_MS) {
    await io.sleep(CODEX_MODEL_VERIFY_POLL_MS);
    const pane = await io.capture();
    if (pane === null) continue;
    if (parseCodexModelPicker(pane)) {
      trace.push('menu opened; backing out');
      for (let i = 0; i < 3; i++) {
        await io.pressKey('Escape');
        await io.sleep(ESC_DELAY_MS);
        const p = await io.capture();
        if (p !== null && !parseCodexModelPicker(p)) break;
      }
      return fail('picker_opened', 'Codex opened its model menu instead of switching; closed it.');
    }
    const fresh = newCodexModelResults(before, codexModelResults(pane));
    const last = fresh[fresh.length - 1];
    if (last?.kind === 'error') return fail('rejected', last.text);
    if (last?.kind === 'changed') {
      if (matches(want, last)) {
        trace.push(`ok ${last.text}`);
        return { ok: true, model: last.model, effort: last.effort, trace };
      }
      return fail('not_verified', `Codex reported: ${last.text}`);
    }
    if (io.transcriptConfirms?.()) {
      trace.push('ok (rollout)');
      return { ok: true, model: want.model, effort: want.effort, trace };
    }
    // The footer alone counts only after a few looks in a row without a
    // result line (the line may be on its way, or scrolled out of reach).
    if (footerMatches(pane, want)) {
      if (++footerHit >= 4) {
        trace.push('ok (footer)');
        return { ok: true, model: want.model, effort: want.effort, trace };
      }
    } else footerHit = 0;
  }
  return fail('not_verified', `Sent ${command}, but Codex did not confirm it.`);
}
