/**
 * Claude Code's own confirmation boxes around auto mode (2.1.357), read from a
 * pane capture. They never reach the transcript:
 *
 *    Bash command
 *    Run shell command
 *   ╌╌╌╌╌╌
 *    rm -rf /tmp/x
 *   ╌╌╌╌╌╌
 *    │ Dangerous rm operation on working directory or its ancestor: /tmp/x
 *    ⚠ Claude Code will automatically block this request in 1:58, to avoid ...
 *
 *    Do you want to proceed?
 *    ❯ 1. Yes
 *      2. No
 *
 * Every sentence wraps at narrow widths. The countdown line goes away once a
 * key is pressed in the box; the box stays. "No" is not always the same row,
 * so an answer goes by label.
 *
 * The command is written by the model and may draw a box of its own, so only
 * what it cannot draw counts: Claude indents every line of it by a column, the
 * dialog's own rules start at column 0 and are as wide as the pane. The rows
 * are read below the last of them, and the whole part there must have the shape
 * above. A box that has the wording but not the shape (or reaches out of the
 * capture) is reported as 'unknown': answered in the terminal only.
 *
 * "Run anyway?" after a block is no box but a banner above the prompt box: see
 * run-anyway.ts.
 */
import { readPromptBox, stripAnsi } from '../../prompt-guard';
import { boxText, styledLines } from './pane-text';
import type { TerminalChoicePrompt } from '../../types';

/** The dialog's own rules: from column 0. Its top border, or the prompt box's. */
export const BORDER_RE = /^[─▔]{10,}\s*$/;
export const DASHED_RE = /^╌{10,}\s*$/;
const INDENTED_RULE_RE = /^\s+─{10,}\s*$/;
const OPTION_RE = /^ (❯| ) (\d)\. (\S.*)$/;
const ROW_WRAP_RE = /^ {5,}\S/;
const ASKS_RE = /^ Do you want to \S/;
const HINT_END_RE = /\besc to cancel$/i;
const CONFIRM_RE =
  /^(?:Auto mode needs your confirmation for this\b|Dangerous rm(?:dir)? operation\b)/;
const COUNTDOWN_RE = /^Claude Code will automatically block this request in(?: (\d+):(\d\d)\b)?/;
/** The gutter / icon Claude draws before a line of the box. */
const GLYPHS_RE = /^[\s│┃|⚠❯●*•]+/;
/** A sentence of the box never takes more lines than this at a readable width. */
const MAX_WRAP_LINES = 5;

export const UNREADABLE_BOX_QUESTION =
  'Claude Code asks to confirm a command and the box could not be read. Open the terminal to answer.';

/**
 * Join wrapped lines. A word longer than the line is cut at the right edge:
 * only then are two pieces joined without a space. For sentences only.
 */
export function unwrap(lines: string[], indent: number, width: number): string {
  let out = '';
  let full = false;
  for (const raw of lines) {
    const text = raw.trim();
    if (!text) continue;
    const word = (out.split(' ').pop() ?? '').length + text.split(' ')[0].length;
    out += !out ? text : full && word > width - indent - 1 ? text : ` ${text}`;
    full = indent + raw.trimEnd().length >= width - 1;
  }
  return out;
}

export const plainLines = (capture: string) => stripAnsi(capture).replace(/\r/g, '').split('\n');
export const lastOf = (lines: string[], re: RegExp) =>
  lines.map((l) => re.test(l)).lastIndexOf(true);

interface ConfirmParts {
  title: string;
  /** As on screen, line breaks included: a wrap cannot be told from a space or a newline. */
  command: string;
  why: string;
  countdown?: { secondsLeft?: number };
  labels: string[];
}

/** The box, only when every line of it is where it belongs; else a short code: what was not. */
function readConfirm(lines: string[], capture: string): ConfirmParts | string {
  const rules = lines.flatMap((l, i) => (DASHED_RE.test(l) ? [i] : []));
  const border = lastOf(lines, BORDER_RE);
  if (border < 0) return 'top_cut';
  if (rules.length !== 2 || border > rules[0]) return 'rules';
  const width = lines[border].trimEnd().length;
  if (rules.some((i) => lines[i].trimEnd().length !== width)) return 'rule_width';
  const title = lines[border + 1].trim();
  if (!title) return 'title';

  let i = rules[1] + 1;
  const blanks = () => {
    while (i < lines.length && !lines[i].trim()) i++;
  };
  const take = (ok: (l: string) => boolean) => {
    const from = i;
    while (i < lines.length && ok(lines[i])) i++;
    return lines.slice(from, i);
  };

  blanks();
  const why = unwrap(
    take((l) => /^ │/.test(l)).map((l) => l.replace(/^ │ ?/, '')),
    3,
    width
  );
  let countdown: ConfirmParts['countdown'];
  if (/^ ⚠/.test(lines[i] ?? '')) {
    const m = COUNTDOWN_RE.exec(
      take((l) => /^ \S/.test(l))
        .map((l) => l.replace(GLYPHS_RE, '').trim())
        .join(' ')
    );
    if (!m) return 'countdown';
    countdown = m[1] !== undefined ? { secondsLeft: Number(m[1]) * 60 + Number(m[2]) } : {};
  }
  if (!CONFIRM_RE.test(why) && !(why && countdown)) return 'reason';
  blanks();
  if (!ASKS_RE.test(lines[i++] ?? '')) return 'question';

  const labels: string[] = [];
  let cursors = 0;
  for (const l of take((x) => !!x.trim())) {
    const m = OPTION_RE.exec(l);
    if (m) {
      // The digit is the key: rows count 1..n.
      if (Number(m[2]) !== labels.length + 1) return 'rows';
      if (m[1] === '❯') cursors++;
      labels.push(m[3].trim());
    } else if (labels.length > 0 && ROW_WRAP_RE.test(l)) {
      labels[labels.length - 1] += ` ${l.trim()}`;
    } else return 'rows';
  }
  const no = labels.filter((l) => /^No\b/.test(l)).length;
  const yes = labels.filter((l) => /^Yes\b/.test(l)).length;
  if (cursors !== 1 || no !== 1 || yes < 1 || yes + no !== labels.length) return 'rows';
  if (new Set(labels).size !== labels.length) return 'rows';

  blanks();
  const hint = take((l) => !!l.trim());
  blanks();
  if (i < lines.length || !HINT_END_RE.test(hint.map((l) => l.trim()).join(' '))) return 'hint';

  const command = boxText(styledLines(capture).slice(rules[0] + 1, rules[1]));
  return { title, command, why, labels, ...(countdown ? { countdown } : {}) };
}

export function parseAutoModeBox(capture: string): TerminalChoicePrompt | null {
  if (!capture) return null;
  const lines = plainLines(capture);
  const bottom = lines.filter((l) => l.trim()).slice(-3);
  const hint = HINT_END_RE.test(bottom.map((l) => l.trim()).join(' '));
  // The prompt box is back: whatever is above it is conversation. Rules drawn by a
  // command are indented and make no prompt box.
  if (!hint && readPromptBox(lines.filter((l) => !INDENTED_RULE_RE.test(l)).join('\n')).found)
    return null;

  // Where only Claude Code itself writes: below the command, else below the border.
  // Without either, a dialog's hint line must say there is a dialog at all.
  const border = lastOf(lines, BORDER_RE);
  const dash = lastOf(lines, DASHED_RE);
  if (border < 0 && dash < 0 && !hint) return null;
  const own = lines.slice(Math.max(border, dash) + 1);
  const firstDash = lines.findIndex((l, i) => i > border && DASHED_RE.test(l));
  const head = border >= 0 && firstDash > border ? lines.slice(border + 1, firstDash) : [];
  const wording = [...head, '', ...own].map((l) => l.replace(GLYPHS_RE, '').trim());
  const says = (re: RegExp) =>
    wording.some((l, i) => l !== '' && re.test(wording.slice(i, i + MAX_WRAP_LINES).join(' ')));

  if (!says(CONFIRM_RE) && !says(COUNTDOWN_RE)) return null;
  const box = readConfirm(lines, capture);
  if (typeof box === 'string')
    return {
      question: UNREADABLE_BOX_QUESTION,
      options: [],
      autoMode: { kind: 'unknown' },
      unreadableReason: box,
    };
  return {
    question: box.why,
    header: box.title,
    options: box.labels.map((label) => ({ label })),
    multiSelect: false,
    autoMode: {
      kind: 'confirm',
      ...(box.command ? { command: box.command } : {}),
      ...(box.countdown ? { countdown: true, ...box.countdown } : {}),
    },
  };
}
