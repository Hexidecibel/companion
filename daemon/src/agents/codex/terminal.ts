/**
 * Codex CLI's terminal side: launch line, the composer (prompt box), overlays,
 * the approval box, start-up screens and the keys that drive them. Everything
 * here was checked against a live Codex 0.165 TUI in tmux (2026-10-28):
 *
 * - Composer: `› <text>` at column 0 above a blank line and the footer
 *   (`<model> · <cwd>`, `← for agents · ? for shortcuts`). The empty composer
 *   shows a DIM placeholder (`Ask Codex to do anything`); a draft is plain
 *   text, continuation lines are indented two spaces. Working shows
 *   `• Working (3s • esc to interrupt)` above the composer.
 * - Text: a fast typed burst counts as a paste, and an Enter that arrives
 *   inside it becomes a newline (a 1.4K-char `send-keys -l` + Enter 150 ms
 *   later stayed a draft). A bracketed paste (`paste-buffer -p`) followed by
 *   Enter submits reliably, multi-line included. Enter while working steers
 *   the running turn, like Claude.
 * - Approval box: digit N selects AND confirms option N (verified for 1 and 2);
 *   the hotkey letters work too. Option 3 ("No, and tell Codex what to do
 *   differently", hotkey esc) aborts the turn ("Conversation interrupted")
 *   and returns to the composer, where the feedback is typed as a new message.
 *   An edit outside the sandbox asks "Would you like to make the following
 *   edits?" with Description / Destination lines instead of `$ command`.
 * - Interrupt: Esc ("esc to interrupt"). Ctrl+C while working opens a "Task is
 *   still running" dialog (Cancel task / Run in background / Exit), and
 *   Ctrl+C on an idle composer QUITS Codex at once. Never send Ctrl+C.
 * - Overlays: Esc twice on an idle composer opens "Browsing transcript" whose
 *   Enter REWINDS the conversation; `?` opens the shortcut sheet
 *   ("? / esc close"). Both close with Esc.
 * - Start-up: a git folder Codex has not been told to trust shows "Folder
 *   access / Trust this folder?" (1. Trust and continue / 2. Back to Agent
 *   Command Center); a plain folder does not, and neither does a folder
 *   already trusted in config.toml. `--dangerously-bypass-approvals-and-
 *   sandbox` asks it too (seen live 2026-10-28: the app's first message hit
 *   it, the paste was dropped and its Enter answered "Trust and continue").
 *   Keys (live): "2" selects AND confirms (-> Agent Command Center); "1"
 *   only selects option 1, Enter confirms it. Esc = "2". Esc from the Command
 *   Center shows a composer, but it is not a session: every message there
 *   just queues ("Queued follow-up inputs") and never runs. Ctrl+C in the
 *   Command Center quits Codex (like Claude's own "No, exit").
 *
 * The approval box as Codex 0.165 draws it:
 *
 *     Would you like to run the following command?
 *
 *     Environment: local
 *
 *     Reason: May I read the repository files outside the sandbox?
 *
 *     $ pwd && ls -la
 *
 *   › 1. Yes, proceed (y)
 *     2. Yes, and don't ask again for commands that start with `pwd` (p)
 *     3. No, and tell Codex what to do differently (esc)
 *
 *     Press enter to confirm or esc to cancel
 */
import { stripAnsi, stripDim, type PromptBoxState } from '../../prompt-guard';
import { CODEX_TRUST, parseTrustPrompt } from '../trust';
import type { TerminalChoicePrompt } from '../../types';
import type {
  AgentTerminal,
  ChoiceKeyPlan,
  ChoiceRequest,
  KeyStep,
  LaunchModelOpts,
  PermissionPrompt,
  StartupPaneState,
  TextChoicePrompt,
} from '../types';
import { isValidEffort, isValidModelId } from '../../model/catalog';

/**
 * The app's spawn mode. Companion starts Claude with
 * `--permission-mode bypassPermissions` (no prompts, no sandbox). Codex's
 * equivalent is `--dangerously-bypass-approvals-and-sandbox`: no approval
 * prompts and no sandbox, i.e. the same trust the user already gives an
 * app-spawned Claude. (`--approve-for-me` would keep the sandbox but routes
 * approvals through an automatic reviewer model, and 0.165 has no
 * `--full-auto`.) Plain `codex` (no mode) keeps Codex's own defaults
 * (on-request approvals, workspace-write sandbox), which the app can answer.
 */
export type CodexPermissionMode = 'bypassPermissions';

export function codexCommand(permissionMode?: CodexPermissionMode, opts?: LaunchModelOpts): string {
  const parts = ['codex'];
  if (permissionMode === 'bypassPermissions')
    parts.push('--dangerously-bypass-approvals-and-sandbox');
  if (opts?.model && isValidModelId(opts.model)) parts.push(`-m ${opts.model}`);
  // No effort flag in 0.175; `-c` is deprecated but still the only launch-time way.
  if (opts?.effort && isValidEffort(opts.effort) && opts.effort !== 'auto') {
    parts.push(`-c model_reasoning_effort=${opts.effort}`);
  }
  return parts.join(' ');
}

const QUESTION_RE = /^(Would you like to .+\?|Do you want to .+\?|Allow .+\?|Approve .+\?)\s*$/i;
const OPTION_RE = /^(?:[›❯>]\s*)?(\d{1,2})\.\s+(.+?)\s*$/;
/** Same, on the untrimmed line: group 1 = everything before the label (its width = label column). */
const OPTION_COL_RE = /^(\s*(?:[›❯>]\s*)?\d{1,2}\.\s+)(\S.*?)\s*$/;
/** Trailing hotkey hint: "(y)", "(esc)", "(p)". */
const HOTKEY_RE = /\s*\(([A-Za-z]{1,6})\)\s*$/;
/** "Press enter to confirm or esc to cancel" (exec/edit), "enter to submit | esc to cancel" (MCP). */
const FOOTER_RE = /press enter to confirm|enter to submit|esc to cancel/i;
/** Scroll indicator between a clipped option list and the footer. */
const SCROLL_RE = /^[↓↑]$/;
/** Collapsed body on short panes: "[… 15 lines] ^a view all". */
const COLLAPSED_RE = /^\[…\s*\d+\s+lines?\]/;
/** Label and description columns of an MCP option are separated by 2+ spaces. */
const DESC_SPLIT_RE = /^(.+?)\s{2,}(\S.*)$/;
/** The options must end within this many non-empty lines of the bottom (not counting the footer, arrows, wraps). */
const MAX_LINES_BELOW = 4;
/** How far up from the bottom to look for the last option at all. */
const MAX_SCAN_LINES = 40;
/** And the question must be at most this many lines above the first option. */
const MAX_QUESTION_ABOVE = 40;
/** The deny option of exec/edit boxes; on small panes it is scrolled out of view (digit 3 still works). */
const CODEX_DENY_LABEL = 'No, and tell Codex what to do differently';

export interface CodexApprovalBox extends PermissionPrompt {
  /** "$ <command>" line, without the "$ ". */
  command?: string;
  reason?: string;
  environment?: string;
  /** Edit approval: the file(s) the patch writes ("Destination: ..."). */
  destination?: string;
  /** Edit approval: "Description: ..." line. */
  description?: string;
  /** Other body lines (an MCP tool's arguments: "text: ..."). */
  details?: string[];
  /** Hotkey per option ("y", "p", "esc"), aligned with options. */
  hotkeys: Array<string | null>;
  /** Index of the highlighted option (›), if shown. */
  selected?: number;
  /**
   * The pane clipped the box (scroll arrow, or the last option cut mid-wrap).
   * A hidden exec/edit deny option is restored as the last option.
   */
  truncated: boolean;
}

const indentOf = (l: string) => l.length - l.trimStart().length;

/** Join a wrapped line: Codex breaks long words after "/" or "-" without a space. */
function joinWrapped(a: string, b: string): string {
  if (!a) return b;
  return /[/-]$/.test(a) ? a + b : `${a} ${b}`;
}

/** The Codex approval box at the bottom of a pane, or null. */
export function parseCodexApprovalBox(content: string): CodexApprovalBox | null {
  const lines = stripAnsi(content || '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''));
  // Last option line from the bottom.
  let end = lines.length - 1;
  let scanned = 0;
  let footer = false;
  let scroll = false;
  while (end >= 0 && !OPTION_RE.test(lines[end].trim())) {
    const t = lines[end].trim();
    if (t) {
      if (FOOTER_RE.test(t)) footer = true;
      else if (SCROLL_RE.test(t)) scroll = true;
      if (++scanned > MAX_SCAN_LINES) return null;
    }
    end--;
  }
  if (end < 0) return null;
  const labelCol = (l: string) => {
    const m = OPTION_COL_RE.exec(l);
    return m ? m[1].length : -1;
  };
  const col = labelCol(lines[end]);
  // Below the last option: its wrapped continuation (indented to the label
  // column), the scroll arrow and the footer. Anything else is the
  // conversation or the composer, and only a few such lines are allowed.
  let below = 0;
  for (let i = end + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || FOOTER_RE.test(t) || SCROLL_RE.test(t)) continue;
    if (indentOf(lines[i]) >= col) continue;
    if (++below > MAX_LINES_BELOW) return null;
  }
  // Up from the last option: more options and wrapped lines (indented at
  // least to the label column) until a blank line or the body.
  let start = end;
  for (let i = end - 1; i >= 0; i--) {
    const t = lines[i].trim();
    if (!t) break;
    if (OPTION_RE.test(t) && labelCol(lines[i]) === col) start = i;
    else if (indentOf(lines[i]) >= col) continue;
    else break;
  }
  // Fold each option with its wrapped lines; trailing wraps of the last
  // option go up to the first line that is not one.
  let last = end;
  while (last + 1 < lines.length) {
    const l = lines[last + 1];
    const t = l.trim();
    if (!t || FOOTER_RE.test(t) || SCROLL_RE.test(t) || indentOf(l) < col) break;
    last++;
  }
  const options: PermissionPrompt['options'] = [];
  const hotkeys: Array<string | null> = [];
  let selected: number | undefined;
  let descCol = -1;
  for (let i = start; i <= last; i++) {
    const raw = lines[i];
    const t = raw.trim();
    const m = OPTION_RE.exec(t);
    if (m && labelCol(raw) === col) {
      if (Number(m[1]) !== options.length + 1) return null; // must be 1., 2., 3. ...
      const text = OPTION_COL_RE.exec(raw)![2];
      const d = DESC_SPLIT_RE.exec(text);
      if (d) {
        options.push({ label: d[1], description: d[2] });
        descCol = col + text.indexOf(d[2], d[1].length);
      } else {
        options.push({ label: text, description: '' });
        descCol = -1;
      }
      if (/^[›❯>]/.test(t)) selected = options.length - 1;
      continue;
    }
    const o = options[options.length - 1];
    if (!o) return null;
    if (descCol >= 0 && indentOf(raw) >= descCol) o.description = joinWrapped(o.description, t);
    else o.label = joinWrapped(o.label, t);
  }
  for (const o of options) {
    const hk = HOTKEY_RE.exec(o.label);
    hotkeys.push(hk ? hk[1].toLowerCase() : null);
    if (hk) o.label = o.label.slice(0, hk.index).trim();
  }
  if (options.length < 2) return null;
  // Codex draws a footer under the box and/or a hotkey after every option;
  // a numbered list in the conversation has neither.
  if (!footer && hotkeys.some((h) => h === null)) return null;
  // Exec/edit boxes end in "No, ... (esc)". With the first option's "(y)"
  // shown but no "(esc)", the pane clipped the list.
  const yesNo = hotkeys[0] === 'y';
  const cut = yesNo && !hotkeys.includes('esc') && hotkeys[hotkeys.length - 1] === null;
  const truncated = scroll || cut;
  if (truncated && yesNo && !hotkeys.includes('esc') && options.length < 3) {
    options.push({ label: CODEX_DENY_LABEL, description: '' });
    hotkeys.push('esc');
  }
  // The question above the options.
  let q = -1;
  for (let i = start - 1; i >= 0 && i >= start - MAX_QUESTION_ABOVE; i--) {
    if (QUESTION_RE.test(lines[i].trim())) {
      q = i;
      break;
    }
  }
  if (q < 0) return null;
  const question = lines[q].trim();
  let command: string | undefined;
  let reason: string | undefined;
  let environment: string | undefined;
  let destination: string | undefined;
  let description: string | undefined;
  const details: string[] = [];
  const body: string[] = [];
  // The field a wrapped line continues (blank lines end it).
  let field: 'command' | 'reason' | 'description' | 'details' | null = null;
  for (let i = q + 1; i < start; i++) {
    const t = lines[i].trim();
    if (!t) {
      if (field !== 'command') field = null;
      continue;
    }
    if (COLLAPSED_RE.test(t)) continue;
    body.push(t);
    if (t.startsWith('$ ') && command === undefined) {
      command = t.slice(2).trim();
      field = 'command';
    } else if (/^Reason:/i.test(t)) {
      reason = t.replace(/^Reason:\s*/i, '');
      field = 'reason';
    } else if (/^Environment:/i.test(t)) {
      environment = t.replace(/^Environment:\s*/i, '');
      field = null;
    } else if (/^Destination:/i.test(t)) {
      destination = t.replace(/^Destination:\s*/i, '');
      field = null;
    } else if (/^Description:/i.test(t)) {
      description = t.replace(/^Description:\s*/i, '');
      field = 'description';
    } else if (field === 'command') command += `\n${t}`;
    else if (field === 'reason') reason = joinWrapped(reason!, t);
    else if (field === 'description') description = joinWrapped(description!, t);
    else if (field === 'details')
      details[details.length - 1] = joinWrapped(details[details.length - 1], t);
    else {
      details.push(t);
      field = 'details';
    }
  }
  const cleanContent = [question, ...body, ...options.map((o, i) => `${i + 1}. ${o.label}`)].join(
    '\n'
  );
  return {
    question,
    options,
    cleanContent,
    hotkeys,
    truncated,
    ...(selected !== undefined ? { selected } : {}),
    ...(command !== undefined ? { command } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(environment !== undefined ? { environment } : {}),
    ...(destination !== undefined ? { destination } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(details.length ? { details } : {}),
  };
}

export function parseCodexPermissionPrompt(content: string): PermissionPrompt | null {
  const box = parseCodexApprovalBox(content);
  return box
    ? { question: box.question, options: box.options, cleanContent: box.cleanContent }
    : null;
}

/** Codex's only choice box in step 2 is the approval box. */
export function parseCodexTextChoicePrompt(content: string): TextChoicePrompt | null {
  const box = parseCodexApprovalBox(content);
  return box
    ? {
        question: box.question,
        multiSelect: false,
        options: box.options,
        cleanContent: box.cleanContent,
      }
    : null;
}

/** The approval box live at the bottom of a pane capture, as the app's choice prompt. */
export function detectCodexActiveChoicePrompt(paneOutput: string): TerminalChoicePrompt | null {
  // The start-up trust prompt ("Yes, trust" / "No"; agents/trust.ts).
  const trust = parseTrustPrompt(paneOutput, CODEX_TRUST);
  if (trust) return trust;
  const box = parseCodexApprovalBox(paneOutput);
  if (!box) return null;
  const detail = [
    box.command ? `$ ${box.command}` : '',
    box.destination ? `Destination: ${box.destination}` : '',
    box.reason ? `Reason: ${box.reason}` : '',
    box.description ? `Description: ${box.description}` : '',
    ...(box.command ? [] : (box.details ?? [])),
  ]
    .filter(Boolean)
    .join('\n');
  return {
    question: detail ? `${box.question}\n${detail}` : box.question,
    header: 'Codex',
    options: box.options.map((o) => ({ label: o.label, description: o.description })),
    multiSelect: false,
  };
}

export const CODEX_APPROVAL_PROMPT_RE =
  /Would you like to (run|make|apply|grant|allow)|Press enter to confirm or esc to cancel/i;

/**
 * Codex's start-up update prompt (codex-cli 0.175, live capture,
 * agents/__tests__/fixtures/codex/live-0175-update-prompt.txt):
 *
 *     Update available · 0.175.0 → 0.176.0
 *     Release notes: https://github.com/openai/codex/releases/latest
 *   › 1. Update now (runs `npm install -g @openai/codex`)
 *     2. Skip
 *     3. Skip until next version
 *     enter continue · esc skip
 *
 * Enter on the default row runs a GLOBAL npm install and then Codex exits
 * ("Please restart Codex."), so text is never typed into it. Esc = Skip.
 */
export interface CodexUpdatePrompt {
  current?: string;
  latest?: string;
}

const UPDATE_TITLE_RE = /Update available\s*·\s*(\S+)\s*→\s*(\S+)/i;
const UPDATE_NOW_RE = /^(?:[›❯>]\s*)?1\.\s+Update now\b/i;
const UPDATE_HINT_RE = /\besc\s+skip\b/i;

export function parseCodexUpdatePrompt(pane: string): CodexUpdatePrompt | null {
  const plain = stripAnsi(pane || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  // The hint must be at the bottom: an old prompt in the scrollback with the
  // composer below it is not a live prompt.
  let hint = -1;
  for (let i = plain.length - 1; i >= Math.max(0, plain.length - 3); i--) {
    if (UPDATE_HINT_RE.test(plain[i])) {
      hint = i;
      break;
    }
  }
  if (hint < 0) return null;
  let option = -1;
  for (let i = hint - 1; i >= Math.max(0, hint - 8); i--) {
    if (UPDATE_NOW_RE.test(plain[i])) {
      option = i;
      break;
    }
  }
  if (option < 0) return null;
  for (let i = option - 1; i >= Math.max(0, option - 6); i--) {
    const m = UPDATE_TITLE_RE.exec(plain[i]);
    if (m) return { current: m[1], latest: m[2] };
  }
  return {};
}

/** Printed by Codex's own updater (codex-cli 0.175 binary strings). */
const SELF_UPDATE_START_RE = /Updating Codex via\b/i;
const SELF_UPDATE_DONE_RE = /Please restart Codex\b/i;
/** A shell prompt as the last line (bash/zsh `$ # %`, fish `>`, `❯`). */
const SHELL_PROMPT_RE = /[$#%>❯➜]\s*$/;
const CODEX_READY_RE = /Ask Codex to do anything|\? for shortcuts|context left|esc to interrupt/i;
/** Full-width rule Codex 0.175 draws above and below the composer. */
const RULE_RE = /^[─━]{10,}$/;

/**
 * Codex's own updater on screen: "Updating Codex via `npm install ...`..."
 * then "Update ran successfully! Please restart Codex." and the shell
 * (`exited`; also the shell prompt after a failed install), or the install
 * still running (`running`). Null when a running Codex comes after those
 * lines (a relaunched Codex draws below them).
 */
function codexSelfUpdate(lines: string[]): 'exited' | 'running' | null {
  let at = -1;
  let done = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (SELF_UPDATE_DONE_RE.test(lines[i])) {
      at = i;
      done = true;
      break;
    }
    if (SELF_UPDATE_START_RE.test(lines[i])) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  const after = lines.slice(at + 1).filter((l) => l.trim() !== '');
  if (after.some((l) => CODEX_READY_RE.test(l) || RULE_RE.test(l.trim()) || l.startsWith('›')))
    return null;
  if (done) return 'exited';
  // npm prints its own lines until the shell is back.
  const last = after[after.length - 1];
  return last && SHELL_PROMPT_RE.test(last) ? 'exited' : 'running';
}

/** A `›` composer line right below one of Codex 0.175's full-width rules. */
function composerUnderRule(lines: string[]): boolean {
  for (let i = 1; i < lines.length; i++) {
    if (
      lines[i].startsWith('›') &&
      !NUMBERED_ROW_RE.test(lines[i]) &&
      RULE_RE.test(lines[i - 1].trim())
    )
      return true;
  }
  return false;
}

export function classifyCodexStartupPane(pane: string): StartupPaneState {
  const p = stripAnsi(pane || '');
  if (
    /Do you trust the (contents|files) of this (directory|folder)|trust this (directory|folder)/i.test(
      p
    )
  )
    return 'trust_prompt';
  if (parseCodexUpdatePrompt(p)) return 'update_prompt';
  const lines = p
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''));
  const selfUpdate = codexSelfUpdate(lines);
  if (selfUpdate === 'exited') return 'update_exited';
  // Installing: the old composer above is not a live Codex.
  if (selfUpdate === 'running') return 'starting';
  if (/Ask Codex to do anything|\? for shortcuts|context left/i.test(p)) return 'ready';
  // 0.175 with a draft (or a thread title) shows neither the placeholder nor
  // the shortcut hint: the composer between its rules is the tell.
  if (composerUnderRule(lines)) return 'ready';
  return 'starting';
}

// ---------------------------------------------------------------------------
// Composer + overlays

/**
 * The composer must start within this many non-empty lines of the bottom
 * (rules not counted: 0.175 puts a status line, a wrapped thread title and a
 * hint line under the composer's closing rule).
 */
const MAX_LINES_BELOW_COMPOSER = 6;
/** Lines a 0.175 composer (between its rules) may span. */
const MAX_DRAFT_LINES = 40;
/** Placeholders a plain (non -e) capture cannot tell from a draft. */
const PLACEHOLDERS = [/^Ask Codex to do anything$/i];
const NUMBERED_ROW_RE = /^›\s*\d{1,2}\.\s/;

/**
 * Codex's composer from a `capture-pane -p -e` capture: the last `›` line at
 * column 0 near the bottom, through the next blank line (0.166) or the
 * composer's closing rule (0.175: `────` lines above and below the composer,
 * status and hint lines under it with no blank line between). The dim
 * placeholder is not a draft. A choice list (`› 1. ...`) or the approval box
 * means there is no composer on screen.
 */
export function readCodexPromptBox(capture: string): PromptBoxState {
  const none = { found: false, draft: '' };
  const lines = (capture || '').replace(/\r/g, '').split('\n');
  const plain = lines.map((l) => stripAnsi(l).replace(/\s+$/, ''));
  if (parseCodexApprovalBox(plain.join('\n'))) return none;
  let below = 0;
  let at = -1;
  let closingRule = -1;
  for (let i = plain.length - 1; i >= 0; i--) {
    const t = plain[i];
    if (t.startsWith('›')) {
      at = i;
      break;
    }
    if (closingRule < 0 && RULE_RE.test(t.trim())) {
      // The composer's closing rule (0.175): everything above it up to `›` is
      // the composer (a long draft wraps over many lines).
      closingRule = i;
      continue;
    }
    if (closingRule >= 0) {
      if (closingRule - i > MAX_DRAFT_LINES) return none;
      continue;
    }
    if (t.trim() !== '') below++;
    if (below > MAX_LINES_BELOW_COMPOSER) return none;
  }
  if (at < 0 || NUMBERED_ROW_RE.test(plain[at])) return none;
  // 0.175 draws a rule right above the composer too; without it the `›` is an
  // old message in the transcript, not the composer.
  if (closingRule >= 0 && !(at > 0 && RULE_RE.test(plain[at - 1].trim()))) return none;
  const parts: string[] = [];
  for (let i = at; i < lines.length; i++) {
    if (i > at && (plain[i].trim() === '' || RULE_RE.test(plain[i].trim()))) break;
    let text = stripDim(lines[i]).replace(/\u00a0/g, ' ');
    if (i === at) text = text.replace(/^\s*›/, '');
    parts.push(text.trim());
  }
  let draft = parts.filter(Boolean).join('\n').trim();
  if (PLACEHOLDERS.some((re) => re.test(draft))) draft = '';
  return { found: true, draft };
}

/** "esc back" / "esc close" / "? / esc close" as its own hint segment, or the transcript pager. */
const CODEX_OVERLAY_HINT_RE =
  /(?:^|·)\s*(?:\?\s*\/\s*)?esc\s+(?:back|close|to close|to go back)\s*(?:·|$)|^Browsing transcript\b/i;

/**
 * An overlay that would eat typed text (or turn Enter into "rewind"): the
 * transcript pager, the shortcut sheet, the Ctrl+C "Task is still running"
 * dialog. Never the approval box (a choice) or the trust prompt (start-up;
 * its "esc back" leaves the session).
 */
export function detectCodexOverlay(capture: string, hintLines = 4): boolean {
  const plain = stripAnsi(capture || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (classifyCodexStartupPane(plain.join('\n')) === 'trust_prompt') return false;
  if (parseCodexApprovalBox(plain.join('\n'))) return false;
  return plain.slice(-hintLines).some((l) => CODEX_OVERLAY_HINT_RE.test(l));
}

// ---------------------------------------------------------------------------
// Keys

/** Time for the turn to abort and the composer to come back after "No (esc)". */
export const CODEX_FEEDBACK_DELAY_MS = 1000;
/** Pause between the bracketed paste and Enter. */
export const CODEX_PASTE_SETTLE_MS = 250;
const CHOICE_KEY_DELAY_MS = 120;

/** Free text: one bracketed paste, then Enter (see the header on paste bursts). */
export function codexTextKeys(text: string): KeyStep[] {
  return [
    { type: 'paste', text },
    { type: 'delay', ms: CODEX_PASTE_SETTLE_MS },
    { type: 'key', key: 'Enter' },
    { type: 'delay', ms: 50 },
  ];
}

/**
 * Keys that answer the approval box. Digit N selects and confirms option N.
 * Free text (the app's "Other") = the box's "No, and tell Codex what to do
 * differently (esc)": Esc aborts the turn, then the text goes in as a new
 * message, which is what that option asks for.
 */
/** Time for the Agent Command Center to open after the trust prompt's "2". */
export const CODEX_TRUST_BACK_DELAY_MS = 1200;

/**
 * Keys for the trust prompt: "Yes, trust" = "1" then Enter (the digit alone
 * only selects); "No" = "2" (confirms "Back to Agent Command Center"), then
 * Ctrl+C there, which quits Codex: an untrusted folder gets no working Codex
 * session (the composer Esc would show only queues messages), so "No" ends
 * it like Claude's "No, exit". Nothing is saved either way but "Yes".
 */
export function codexTrustKeys(index: number): ChoiceKeyPlan {
  if (index === 0)
    return {
      description: 'codex trust prompt: Trust and continue',
      warnings: [],
      steps: [
        { type: 'key', key: '1' },
        { type: 'delay', ms: CHOICE_KEY_DELAY_MS },
        { type: 'key', key: 'Enter' },
      ],
    };
  return {
    description: 'codex trust prompt: not trusted (back, then quit Codex)',
    warnings: [],
    steps: [
      { type: 'key', key: '2' },
      { type: 'delay', ms: CODEX_TRUST_BACK_DELAY_MS },
      { type: 'key', key: 'C-c' },
    ],
  };
}

export function codexChoiceKeys(req: ChoiceRequest): ChoiceKeyPlan {
  const { selectedIndices, optionCount, multiSelect, otherText } = req;
  const warnings: string[] = [];
  if (req.trust) {
    if (otherText !== undefined || (selectedIndices[0] ?? -1) < 0 || selectedIndices[0] > 1)
      return {
        description: 'codex trust prompt: only "Yes, trust" or "No"',
        warnings: ['The trust prompt takes only "Yes, trust" or "No"; nothing sent'],
        steps: [],
      };
    return codexTrustKeys(selectedIndices[0]);
  }
  if (otherText !== undefined) {
    return {
      description: `codex choice: decline (esc) + feedback "${otherText.substring(0, 60)}"`,
      warnings,
      steps: [
        { type: 'key', key: 'Escape' },
        { type: 'delay', ms: CODEX_FEEDBACK_DELAY_MS },
        ...codexTextKeys(otherText),
      ],
    };
  }
  if (multiSelect || selectedIndices.length > 1)
    warnings.push('Codex choice boxes are single-select; sending the first selection only');
  const idx = selectedIndices[0] || 0;
  const num = idx + 1;
  const steps: KeyStep[] = [];
  if (num <= 9) {
    steps.push({ type: 'key', key: String(num) });
  } else {
    for (let i = 0; i < idx; i++) {
      steps.push({ type: 'key', key: 'Down' });
      steps.push({ type: 'delay', ms: CHOICE_KEY_DELAY_MS });
    }
    steps.push({ type: 'key', key: 'Enter' });
  }
  return {
    description: `codex choice: index ${idx} (option ${num}) of ${optionCount}`,
    warnings,
    steps,
  };
}

export const codexTerminal: AgentTerminal<CodexPermissionMode> = {
  launchCommand: codexCommand,
  readPromptBox: readCodexPromptBox,
  detectOverlay: detectCodexOverlay,
  parsePermissionPrompt: parseCodexPermissionPrompt,
  parseTextChoicePrompt: parseCodexTextChoicePrompt,
  detectActiveChoicePrompt: detectCodexActiveChoicePrompt,
  approvalPromptRe: CODEX_APPROVAL_PROMPT_RE,
  choiceKeys: codexChoiceKeys,
  classifyStartupPane: classifyCodexStartupPane,
  textKeys: codexTextKeys,
  // Esc stops the turn; Ctrl+C would open a dialog (working) or quit Codex (idle).
  interruptKeys: () => [{ type: 'key', key: 'Escape' }],
  requiresLiveChoiceBox: true,
  verifySubmit: true,
  // A daemon with its own HOME (the probe sandbox) must still hand Codex the
  // real home: auth.json and the rollouts the watcher reads live there.
  launchEnv: ({ codexHome }): Record<string, string> =>
    codexHome ? { CODEX_HOME: codexHome } : {},
};
