/**
 * Claude Code's terminal side: launch line, TUI reading (prompt box, overlays,
 * choice / permission boxes, start-up screens) and the keys that answer a
 * choice box. Thin wrappers over the existing parser / prompt-guard code; the
 * Claude-only pieces that had no better home (launch command, start-up screen,
 * approval regex, choice key sequence) live here and are re-exported from their
 * old modules.
 */
import {
  detectActiveChoicePrompt as parserDetectActiveChoicePrompt,
  parsePermissionPrompt,
  parseTextChoicePrompt,
} from '../../parser';
import { detectOverlay, readPromptBox } from '../../prompt-guard';
import {
  POST_ENTER_DELAY_MS,
  POST_OTHER_SELECT_DELAY_MS,
  POST_TEXT_DELAY_MS,
  POST_TEXT_INPUT_DELAY_MS,
} from '../../constants';
import { CLAUDE_BYPASS, CLAUDE_TRUST, parseTrustPrompt } from '../trust';
import { parseClaudeAuqBox } from './auq-box';
import {
  dialogIdentity,
  isApprovalWording,
  parseApprovalBox,
  unreadableApproval,
} from './approval-box';
import { BORDER_RE, parseAutoModeBox } from './auto-mode-box';
import { stripAnsi } from './pane-text';
import { parseRunAnyway } from './run-anyway';
import type { TerminalChoicePrompt } from '../../types';
import type {
  AgentTerminal,
  ChoiceKeyPlan,
  ChoiceRequest,
  KeyStep,
  LaunchModelOpts,
  StartupPaneState,
} from '../types';
import { isValidModelId } from '../../model/catalog';
import { isPermissionMode } from '../../permission-mode/modes';
import type { PermissionMode } from '../../permission-mode/protocol';

/** Permission modes the app may start Claude with (`claude --permission-mode`). */
export type ClaudePermissionMode = PermissionMode;

/** The shell line typed into a new session to start Claude. */
/** Efforts `claude --effort` accepts ('auto' = no flag). */
const CLAUDE_LAUNCH_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export function claudeCommand(
  permissionMode?: ClaudePermissionMode,
  opts?: LaunchModelOpts
): string {
  const parts = ['claude'];
  // Allowlisted here too: a saved config could hold anything.
  if (isPermissionMode(permissionMode)) parts.push(`--permission-mode ${permissionMode}`);
  if (opts?.model && isValidModelId(opts.model)) parts.push(`--model ${opts.model}`);
  if (opts?.effort && CLAUDE_LAUNCH_EFFORTS.includes(opts.effort))
    parts.push(`--effort ${opts.effort}`);
  return parts.join(' ');
}

/**
 * What a freshly started session's screen shows. Claude Code in
 * bypass-permissions mode parks at a one-time "Yes, I accept" warning per
 * folder; a new folder may ask whether to trust it. Herald never answers either
 * on the user's behalf.
 */
export function classifyStartupPane(pane: string): StartupPaneState {
  const p = pane || '';
  if (/Bypass\s+Permissions\s+mode/i.test(p) && /Yes,? I accept/i.test(p)) return 'bypass_warning';
  if (/Do you trust the files in this folder|trust this folder/i.test(p)) return 'trust_prompt';
  // Claude's own input box / footer. A bare "❯" is not enough: a shell prompt
  // (after "No, exit") can use it too, and the first prompt must never be typed
  // into a shell.
  if (/for shortcuts|bypass permissions on|⏸ [a-z ]+ on\b|shift\+tab to cycle|Try "/i.test(p))
    return 'ready';
  if (/❯/.test(p) && /[─━]{10,}/.test(p)) return 'ready';
  return 'starting';
}

/**
 * The live choice box; the start-up prompts first, as "Yes, ..." / "No" whatever
 * order Claude draws them in (claudeTrustKeys goes by the rows on screen).
 */
export function detectActiveChoicePrompt(paneOutput: string): TerminalChoicePrompt | null {
  if (!paneOutput) return null;
  paneOutput = withoutNamedRule(paneOutput);
  // Everything inside a box is written by the model or a web page and can draw any
  // other prompt. What Claude Code itself puts right under the box's rule decides.
  const auq = hasQuestionTitle(paneOutput) ? parseClaudeAuqBox(paneOutput) : null;
  if (auq) return auq;
  const own = parseAutoModeBox(paneOutput) ?? parseApprovalBox(paneOutput);
  if (own) return own;
  const other =
    parseTrustPrompt(paneOutput, CLAUDE_BYPASS) ??
    parseTrustPrompt(paneOutput, CLAUDE_TRUST) ??
    parseClaudeAuqBox(paneOutput);
  if (other) return other;
  const generic = parserDetectActiveChoicePrompt(paneOutput);
  if (!generic) return null;
  // Asks for permission, but the box around it was not recognized.
  if (isApprovalWording(generic.question)) return unreadableApproval('no_box', generic.question);
  const identity = dialogIdentity(paneOutput);
  return identity ? { ...generic, identity } : generic;
}

/**
 * A session with a name keeps the prompt box's top rule, with the name in it, under
 * a permission box: "──── create-p-txt ─". It says nothing about the box above.
 */
function withoutNamedRule(pane: string): string {
  const raw = pane.trimEnd().split('\n');
  const last = stripAnsi(raw[raw.length - 1]).trimEnd();
  const above = raw.slice(0, -1).filter((l) => stripAnsi(l).trim());
  const hint = stripAnsi(above[above.length - 1] ?? '');
  return /^─{4,} \S.* ─+$/.test(last) && /\besc to cancel\s*$/i.test(hint)
    ? raw.slice(0, -1).join('\n')
    : pane;
}

/** The line under the last full-width rule is a question's title or tab bar. */
function hasQuestionTitle(pane: string): boolean {
  const lines = stripAnsi(pane).replace(/\r/g, '').split('\n');
  for (let i = lines.length - 2; i >= 0; i--) {
    if (!BORDER_RE.test(lines[i])) continue;
    // The older layout draws a second rule above "Chat about this".
    if (/^[❯ ] (?:\d{1,2}\. )?Chat about this\s*$/.test(lines[i + 1])) continue;
    // Plan mode puts "Planning: <file>" (may wrap) and an empty line above the title.
    let title = i + 1;
    if (/^ {2}Planning: \S/.test(lines[title])) {
      while (title < lines.length && lines[title].trim() !== '') title++;
      title++;
    }
    return /^ {2}Ask(?: · | {2}\S)|^ [☐☒✔] \S|^←\s.*→\s*$/.test(lines[title] ?? '');
  }
  return false;
}

/** A pane showing a tool-approval prompt (auto-approval verifies this before sending "yes"). */
export const CLAUDE_APPROVAL_PROMPT_RE =
  /\(Y\)es\s*\/\s*\(N\)o|Do you want to (proceed|run|allow|execute|make this edit to|create|overwrite)\b|Approve\?|Allow this|Yes\/No/i;

/** ms between key presses: the picker repaints between keypresses. */
export const CHOICE_KEY_DELAY_MS = 120;

/**
 * Keys for a start-up prompt. Index 0 = yes, 1 = no. Numbered rows take their
 * digit; plain rows (2.1.316) ignore digits: arrows from the cursor, then Enter.
 * Without the rows nothing is sent: Enter alone would be "No, exit".
 */
function claudeTrustKeys(req: ChoiceRequest): ChoiceKeyPlan {
  const layout = req.trustLayout;
  const index = req.selectedIndices[0];
  if (!layout || req.otherText !== undefined || (index !== 0 && index !== 1)) {
    return {
      description: 'claude trust prompt: only yes or no',
      warnings: ['The trust prompt takes only yes or no; nothing sent'],
      steps: [],
    };
  }
  const row = index === 0 ? layout.yes : layout.no;
  const description = `claude trust prompt: ${index === 0 ? 'yes' : 'no'}`;
  if (layout.numbered) {
    return { description, warnings: [], steps: [{ type: 'key', key: String(row + 1) }] };
  }
  const steps: KeyStep[] = [];
  for (let i = layout.cursor; i !== row; i += row > layout.cursor ? 1 : -1) {
    steps.push({ type: 'key', key: row > layout.cursor ? 'Down' : 'Up' });
    steps.push({ type: 'delay', ms: CHOICE_KEY_DELAY_MS });
  }
  steps.push({ type: 'key', key: 'Enter' });
  return { description, warnings: [], steps };
}

/**
 * Keys that answer Claude Code's choice box (AskUserQuestion picker).
 *
 * The picker renders NUMBERED options (1., 2., 3., ...). Pressing the option's
 * digit is far more robust than positional arrow walking (no cumulative cursor
 * drift), so digit keys are the primary mechanism. Verified against a live
 * picker (Claude Code 2.1.x):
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
 */
export function claudeChoiceKeys(req: ChoiceRequest): ChoiceKeyPlan {
  const { selectedIndices, optionCount, multiSelect, otherText } = req;
  if (req.trust) return claudeTrustKeys(req);
  const steps: KeyStep[] = [];
  const warnings: string[] = [];
  const key = (k: string) => steps.push({ type: 'key', key: k });
  const delay = (ms: number) => steps.push({ type: 'delay', ms });

  if (otherText !== undefined) {
    // "Other" / free-text ("Type something.") is the numbered row AFTER the real
    // options, i.e. position (optionCount + 1). Pressing its digit highlights it and
    // opens an inline text field (no submit); then we type the text and press Enter.
    const otherNumber = optionCount + 1; // 1-based position of "Type something."
    if (otherNumber <= 9) {
      key(String(otherNumber));
    } else {
      // >9 options: digit can't address the Other row — walk down to it instead.
      for (let i = 0; i < optionCount; i++) {
        key('Down');
        delay(CHOICE_KEY_DELAY_MS);
      }
      key('Enter');
    }
    // Wait for the inline text field to open before typing.
    delay(POST_OTHER_SELECT_DELAY_MS);
    // Type the free-text (replaces the "Type something." label in place).
    steps.push({ type: 'text', text: otherText });
    delay(POST_TEXT_INPUT_DELAY_MS);
    key('Enter');
    return {
      description: `choice: Other "${otherText.substring(0, 60)}" (option ${otherNumber})`,
      warnings,
      steps,
    };
  }

  if (multiSelect) {
    // Multi-select: each option has a [ ] checkbox. Pressing the option's digit
    // toggles that checkbox in place (cursor stays put, nothing submits), so we can
    // address selected options directly with no positional drift. After toggling,
    // Right arrow opens the "Submit answers / Cancel" review screen and "1" confirms.
    const sorted = [...new Set(selectedIndices)].sort((a, b) => a - b);
    for (const idx of sorted) {
      const num = idx + 1; // 1-based option number
      if (num > 9) {
        // Digit keys can't address rows past 9; AskUserQuestion never has this many.
        warnings.push(`Multi-select option ${num} exceeds digit range, skipping`);
        continue;
      }
      key(String(num));
      delay(CHOICE_KEY_DELAY_MS);
    }
    // Open the review/Submit screen, then confirm with "1. Submit answers".
    key('Right');
    delay(POST_OTHER_SELECT_DELAY_MS);
    key('1');
    return {
      description: `multi-select choice: indices [${sorted.join(',')}] of ${optionCount}`,
      warnings,
      steps,
    };
  }

  // Single-select: pressing the option's digit selects AND submits in one keypress.
  const idx = selectedIndices[0] || 0;
  const num = idx + 1; // 1-based option number
  if (num <= 9) {
    key(String(num));
  } else {
    // >9 options: fall back to arrow navigation + Enter.
    for (let i = 0; i < idx; i++) {
      key('Down');
      delay(CHOICE_KEY_DELAY_MS);
    }
    key('Enter');
  }
  return {
    description: `single-select choice: index ${idx} (option ${num}) of ${optionCount}`,
    warnings,
    steps,
  };
}

/** Free text: typed literally, a pause for the TUI to take it, then Enter. */
export function claudeTextKeys(text: string): KeyStep[] {
  return [
    { type: 'text', text },
    { type: 'delay', ms: POST_TEXT_DELAY_MS },
    { type: 'key', key: 'Enter' },
    { type: 'delay', ms: POST_ENTER_DELAY_MS },
  ];
}

export const claudeTerminal: AgentTerminal<ClaudePermissionMode> = {
  launchCommand: claudeCommand,
  readPromptBox,
  detectOverlay,
  parsePermissionPrompt,
  parseTextChoicePrompt,
  detectActiveChoicePrompt,
  parseRunAnyway,
  approvalPromptRe: CLAUDE_APPROVAL_PROMPT_RE,
  choiceKeys: claudeChoiceKeys,
  classifyStartupPane,
  textKeys: claudeTextKeys,
  interruptKeys: () => [{ type: 'key', key: 'C-c' }],
};
