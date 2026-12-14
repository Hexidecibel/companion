/**
 * Claude Code's typed `/model <name>` and `/effort <level>` as seen on the
 * pane (Claude Code 2.1.347; fixtures under
 * __tests__/fixtures/cc-contract/{model,effort}-cc2.1.347-*):
 *
 *   ❯ /model sonnet
 *     ⎿  Set model to Sonnet 5.5 and saved as your default for new sessions
 *   ❯ /effort high
 *     ⎿  Set effort level to high (saved as your default for new sessions): ...
 *   ❯ /effort bogus
 *     ⎿  Unknown option: bogus. Options: low, medium, ...
 *
 * Mid-conversation (cache warm), `/model` first asks:
 *
 *   Switch model?
 *   Your next response will be slower and use more tokens
 *   ...
 *   ❯ 1. Yes, switch to Haiku 5.5
 *     2. No, go back
 *   enter to confirm · esc to cancel
 *
 * ("Change effort level?" exists in the binary too; never seen live, handled
 * the same way.) Declining leaves a transient "Kept model as Haiku 5.5".
 */
import { stripAnsi } from '../../prompt-guard';
import { parseSwitchOutput } from '../../model/transcript-state';

export interface ClaudeSwitchConfirm {
  kind: 'model' | 'effort';
  /** Digit that confirms ("1. Yes, ..."). */
  confirmKey: string;
  /** The "Yes" row's text. */
  yesLabel: string;
}

const CONFIRM_TITLE_RE = /^\s*(Switch model\?|Change effort level\?)\s*$/;
const YES_ROW_RE = /^\s*(?:[❯›>]\s*)?(\d)\.\s+(Yes\b.*?)\s*$/;
const FOOTER_RE = /enter to confirm|esc to cancel/i;

/** The switch confirmation box at the bottom of the pane, or null. */
export function parseClaudeSwitchConfirm(pane: string): ClaudeSwitchConfirm | null {
  const lines = stripAnsi(pane).split('\n');
  let title = -1;
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 40; i--) {
    if (CONFIRM_TITLE_RE.test(lines[i])) {
      title = i;
      break;
    }
  }
  if (title < 0) return null;
  const kind = /model/i.test(lines[title]) ? 'model' : 'effort';
  let yes: RegExpExecArray | null = null;
  let footer = false;
  for (let i = title + 1; i < lines.length; i++) {
    if (!yes) yes = YES_ROW_RE.exec(lines[i]);
    if (FOOTER_RE.test(lines[i])) footer = true;
  }
  if (!yes || !footer) return null;
  return { kind, confirmKey: yes[1], yesLabel: yes[2] };
}

export type ClaudeSwitchResult =
  | { ok: true; modelLabel?: string; effort?: string; text: string }
  | { ok: false; text: string };

/** CLI wording of a refused /model or /effort. */
const FAILURE_RE =
  /^(Unknown option|Model '.*' not found|Couldn't|Could not|Invalid|Not applied|Kept model as|Error|Failed)/i;

/**
 * The CLI's answer to `command` (exactly as typed, e.g. "/model sonnet"):
 * the `⎿` block under the LAST echo of the command. null = no answer yet.
 * A "Kept model as ..." notice (the confirmation was declined) counts as a failure.
 */
export function readClaudeSwitchResult(pane: string, command: string): ClaudeSwitchResult | null {
  const lines = stripAnsi(pane).split('\n');
  const echo = new RegExp(`^\\s*[❯›>]\\s*${command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (echo.test(lines[i])) {
      at = i;
      break;
    }
  }
  if (at >= 0) {
    for (let i = at + 1; i < lines.length && i <= at + 3; i++) {
      const m = /^\s*⎿\s+(.*\S)\s*$/.exec(lines[i]);
      if (!m) continue;
      const parts = [m[1]];
      for (let j = i + 1; j < lines.length; j++) {
        const cont = /^\s{3,12}(\S.*?)\s*$/.exec(lines[j]); // right-aligned notices are far out
        if (!cont || /^[❯›>⎿─▔]/.test(cont[1])) break;
        parts.push(cont[1]);
      }
      const text = parts.join(' ');
      const applied = parseSwitchOutput(text);
      if (applied) return { ok: true, ...applied, text };
      if (FAILURE_RE.test(text)) return { ok: false, text };
      return { ok: false, text };
    }
  }
  const kept = lines.map((l) => /\b(Kept model as .+?)\s*$/.exec(l.trim())).find(Boolean);
  if (kept) return { ok: false, text: kept[1] };
  return null;
}
