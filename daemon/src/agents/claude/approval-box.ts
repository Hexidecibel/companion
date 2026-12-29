/**
 * Claude Code's permission boxes, read from a pane capture (real ones in
 * __tests__/fixtures/approval):
 *
 *   ────────────────────────────── (full width, column 0)
 *    Bash command                  title
 *    Create m1 and m2              detail (a file, a description, an MCP tool)
 *
 *   ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *    │ touch m1                    the command, diff or arguments; the "│" only
 *    │ touch m2                    before a part of several lines
 *   ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *
 *    A variable in this command can't be checked before it runs
 *
 *    Do you want to proceed?
 *    ❯ 1. Yes
 *      2. No
 *
 *    ↑ 32 more lines               when the box is taller than the pane: its top is cut
 *    tab to amend · esc to cancel
 *
 * The plan box has a "▔" border; everything below it is indented by two columns:
 *
 *   ▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
 *      Ready to code?
 *     ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *      1. Create p.txt
 *     ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌ (a long plan has "↓" at its last line instead)
 *     ──────────────────────────
 *      Would you like to proceed?
 *      ❯ 1. Yes, and use auto mode
 *        2. Yes, manually approve edits
 *        3. Tell Claude what to change      a text field, not a row
 *           shift+tab to approve with this feedback
 *
 * All of them ask the same question with the same rows, so what a box is about
 * is part of its identity: an answer to one must never reach another. The text
 * inside is written by the model or a web page. Only what it cannot draw
 * counts: rules at their own column, and the LAST numbered rows, from "1.".
 *
 * A box with this wording that cannot be read, or with a text field open (a
 * digit would be typed into it), is `unreadable`: no options, answered in the
 * terminal only.
 */
import type { ApprovalBox, TerminalChoicePrompt } from '../../types';
import { fnv1a } from '../../herald/text';
import { BORDER_RE, DASHED_RE, lastOf, plainLines, unwrap } from './auto-mode-box';
import { BOX_TOOLS } from './box-tools';
import { boxText, gutterAt, styledLines, type StyledLine } from './pane-text';

const ASKS_LINE_RE = /^ (?:Do you want to|Would you like to)(?: \S|$)/;
/** The same wording as another parser joined it. */
const APPROVAL_WORDING_RE = /\b(?:Do you want to|Would you like to proceed)\b/i;
const HINT_END_RE = /\besc to cancel$/i;
/** The hint of a box whose rows take a digit. Amending ("tab" was pressed) it loses the first part. */
const HINT_ROWS_RE = /\btab to amend\b|\benter to confirm\b/i;
/**
 * Rows between "Yes" and "No" that take a digit with the cursor on them.
 * "Yes, and don't ask again for: npm run *" does not: its pattern is a text field.
 */
const PLAIN_ROW_RE =
  /^Yes, and (?:switch to|always allow access to|don['’]t ask again for this tool)\b/;
/** The normal prompt's status line: the box above it is history. */
const TOOLBAR_RE = /⏵⏵|⏸ [a-z ]+ on\b|esc to interrupt|\? for shortcuts|^\s*❯\s*$/;
/** "(esc)", "(shift+tab)": the key, not the answer. */
const KEY_HINT_RE = /\s*\((?:esc|tab|enter|(?:shift|ctrl|alt)\+[a-z]+)\)$/i;
const HINT_MAX_LINES = 6;
const MORE_LINES_RE = /^ ↑ (\d+) more lines?$/;
/** Drawn at the right end of the title line. */
const TITLE_HINT_RE = /\s{2,}ctrl\+x r\b.*$/;
/** After it, when several boxes wait: which one this is. */
const POSITION_RE = /(?:\s{2}| · )(\d+) of \d+$/;
const THIS_TOOL_RE = /^ │ This tool: (\S.*)$/;

const PLAN_TITLE = 'Ready to code?';
const PLAN_RULE_RE = /^ {2}─{10,}$/;
const PLAN_DASHED_RE = /^ {2}╌{10,}$/;
const PLAN_ASKS_RE = /(?:^|[.!:] )Would you like to proceed\?$/;
const PLAN_FEEDBACK_LABEL = 'Tell Claude what to change';
const PLAN_FEEDBACK_RE = /^\s+shift\+tab to approve with this feedback$/;

export const UNREADABLE_APPROVAL_QUESTION =
  'Claude Code asks for your approval and the box could not be read. Open the terminal to answer.';
export const OPEN_FIELD_QUESTION =
  'Claude Code asks for your approval and a text field is open in its box. Finish it in the terminal.';

export function unreadableApproval(
  /** Short code for the log. */
  unreadableReason: string,
  seen = '',
  textField?: TerminalChoicePrompt['textField']
): TerminalChoicePrompt {
  return {
    question: textField ? OPEN_FIELD_QUESTION : UNREADABLE_APPROVAL_QUESTION,
    options: [],
    approval: { unreadable: true },
    identity: fnv1a(seen),
    unreadableReason,
    ...(textField ? { textField } : {}),
  };
}

/** Text that asks for permission: only this file may offer its rows. */
export const isApprovalWording = (question: string): boolean =>
  APPROVAL_WORDING_RE.test(question.trim());

interface Rows {
  labels: string[];
  cursor: number;
  /** Counted 1..n with one cursor. */
  ok: boolean;
  /** The last row is the plan's text field. */
  field: boolean;
  /** Index of the first line below the rows. */
  next: number;
}

/** The rows from `first` ("1.") on, indented by `by` columns. */
function readRows(lines: string[], first: number, end: number, by: number, width: number): Rows {
  const rowRe = new RegExp(`^ {${by}}([❯ ]) (\\d{1,2})\\. (\\S.*)$`);
  const wrapRe = new RegExp(`^ {${by + 4},}\\S`);
  const rows: string[][] = [];
  let cursor = -1;
  let cursors = 0;
  let ordered = true;
  let field = false;
  let i = first;
  for (; i <= end && lines[i]; i++) {
    const m = rowRe.exec(lines[i]);
    if (m) {
      if (Number(m[2]) !== rows.length + 1 || field) ordered = false;
      if (m[1] === '❯') {
        cursors++;
        cursor = rows.length;
      }
      rows.push([m[3]]);
    } else if (rows.length && PLAN_FEEDBACK_RE.test(lines[i])) field = true;
    else if (rows.length && wrapRe.test(lines[i])) rows[rows.length - 1].push(lines[i].trim());
    else break;
  }
  const labels = rows.map((r) =>
    unwrap(r, by + 5, width)
      .replace(KEY_HINT_RE, '')
      .trim()
  );
  return {
    labels,
    cursor,
    ok: ordered && cursors === 1 && new Set(labels).size === labels.length,
    field,
    next: i,
  };
}

const lastContent = (lines: string[]): number => {
  let end = lines.length - 1;
  while (end >= 0 && !lines[end]) end--;
  return end;
};

const options = (labels: string[]) => labels.map((label) => ({ label }));

/** The plan box, below its "▔" border. */
function parsePlanBox(
  styled: StyledLine[],
  lines: string[],
  border: number,
  end: number
): TerminalChoicePrompt | null {
  if (lines[border + 1]?.trim() !== PLAN_TITLE) return null;
  const width = lines[border].length;
  const seen = lines.slice(border + 1, end + 1);
  const bad = (why: string, field?: 'plan') => unreadableApproval(why, seen.join('\n'), field);
  const own = (re: RegExp) => (l: string, i: number) =>
    i > border && l.length === width - 2 && re.test(l) ? [i] : [];
  const rule = lines.flatMap(own(PLAN_RULE_RE)).pop();
  const top = lines.flatMap(own(PLAN_DASHED_RE))[0];
  if (rule === undefined || top === undefined || top > rule) return bad('plan_rules');

  let first = end;
  while (first > rule && !/^ {3}[❯ ] 1\. \S/.test(lines[first])) first--;
  if (first === rule) return bad('plan_rows');
  const question = unwrap(lines.slice(rule + 1, first), 3, width);
  const rows = readRows(lines, first, end, 3, width);
  const rest = lines.slice(rows.next, end + 1).filter(Boolean);
  if (rest.length > HINT_MAX_LINES || rest.some((l) => TOOLBAR_RE.test(l))) return null;
  if (!PLAN_ASKS_RE.test(question)) return bad('plan_question');
  if (!HINT_END_RE.test(rest.join(' '))) return bad('hint');
  if (!rows.ok) return bad('plan_rows');
  const field = rows.field ? rows.labels.length - 1 : -1;
  if (field >= 0 && rows.cursor === field) return bad('plan_field', 'plan');
  const labels = field >= 0 ? rows.labels.slice(0, field) : rows.labels;
  if (labels.length < 2) return bad('plan_rows');

  // A plan longer than the box has an arrow at its right edge.
  let bottom = rule - 1;
  while (bottom > top && !lines[bottom]) bottom--;
  const closed = bottom > top && PLAN_DASHED_RE.test(lines[bottom]);
  let more = !closed;
  const body = lines.slice(top + 1, closed ? bottom : rule).map((l) => {
    const m = l.length >= width - 2 ? /^(.*?)\s{2,}[↑↓↕]$/.exec(l) : null;
    if (m) more = true;
    return m ? m[1] : l;
  });
  const command = boxText(styled.slice(top + 1, top + 1 + body.length), body, 3);
  return {
    question,
    header: PLAN_TITLE,
    options: options(labels),
    multiSelect: false,
    approval: {
      title: PLAN_TITLE,
      ...(command ? { command } : {}),
      ...(more ? { clipped: true } : {}),
      ...(field >= 0 ? { terminalOnly: [PLAN_FEEDBACK_LABEL] } : {}),
    },
    identity: fnv1a(lines.slice(border + 1, rule).join('\n')),
    width,
  };
}

/**
 * What a box without its top is, by what Claude Code itself writes below the
 * body: "make this edit to a.txt", "create a.txt", "This tool: ...", or a shell
 * command (nothing else has several lines throughout). Null = cannot tell.
 */
function kindBelow(
  question: string,
  labels: string[],
  body: StyledLine[],
  below: string[]
): Pick<ApprovalBox, 'title' | 'detail'> | null {
  const file = /^Do you want to (make this edit to|create) (\S.*)\?$/.exec(question);
  if (file) return { title: file[1] === 'create' ? 'Create file' : 'Edit file', detail: file[2] };
  if (question !== 'Do you want to proceed?') return null;
  const tool = below.map((l) => THIS_TOOL_RE.exec(l)?.[1]).filter(Boolean);
  if (tool.length) return { title: 'Tool use', detail: tool[tool.length - 1] };
  const shell =
    body.some((l) => l.text) &&
    body.every((l, i) => !l.text || gutterAt(l, i === 0) >= 0) &&
    !labels.some((l) => /\bthis tool\b/.test(l)) &&
    labels.some((l) => /^Yes, and (?:always allow|don't ask again for|switch to auto)/.test(l));
  return shell ? { title: 'Bash command' } : null;
}

export function parseApprovalBox(capture: string): TerminalChoicePrompt | null {
  if (!capture) return null;
  const styled = styledLines(capture);
  const lines = styled.map((l) => l.text);
  const end = lastContent(lines);
  const border = lastOf(lines, BORDER_RE);
  if (border >= 0 && lines[border].startsWith('▔')) {
    return parsePlanBox(styled, lines, border, end);
  }
  const dash = lastOf(lines, DASHED_RE);
  const from = Math.max(border, dash) + 1;

  let first = end;
  while (first >= from && !/^ [❯ ] 1\. \S/.test(lines[first])) first--;
  if (first < from) {
    const own = lines.slice(from, end + 1);
    const hint = HINT_END_RE.test(
      own
        .slice(-3)
        .map((l) => l.trim())
        .join(' ')
    );
    return hint && own.some((l) => ASKS_LINE_RE.test(l))
      ? unreadableApproval('no_rows', lines[border + 1])
      : null;
  }

  // The paragraph right above the rows asks the question.
  let qEnd = first - 1;
  while (qEnd >= from && !lines[qEnd]) qEnd--;
  let qTop = qEnd;
  while (qTop > from && !ASKS_LINE_RE.test(lines[qTop]) && lines[qTop - 1]) qTop--;
  if (qEnd < from || !ASKS_LINE_RE.test(lines[qTop])) return null;
  const width = lines[Math.max(border, dash)]?.length ?? Infinity;
  const question = unwrap(lines.slice(qTop, qEnd + 1), 1, width);

  const rows = readRows(lines, first, end, 1, width);
  const rest = lines.slice(rows.next, end + 1).filter(Boolean);
  if (rest.length > HINT_MAX_LINES || rest.some((l) => TOOLBAR_RE.test(l))) return null;
  const more = rest.flatMap((l) => MORE_LINES_RE.exec(l)?.[1] ?? []);
  const hidden = Number(more[0] ?? 0);

  const titleLine = border >= 0 && border + 1 < qTop ? lines[border + 1] : '';
  const position = POSITION_RE.exec(titleLine)?.[1];
  const title = titleLine.replace(POSITION_RE, '').replace(TITLE_HINT_RE, '').trim();
  const rules = lines.flatMap((l, k) => (k > border && DASHED_RE.test(l) ? [k] : []));
  const same = rules.every((k) => lines[k].length === width);
  const bad = (why: string, field?: 'amend') =>
    unreadableApproval(why, [title, ...lines.slice(from, end + 1), question].join('\n'), field);
  if (!rows.ok || rows.labels.length < 2 || rows.field) return bad('rows');
  if (!same) return bad('rule_width');
  if (more.length > 1) return bad('more_lines');
  // With "tab" pressed the row under the cursor is a text field: a digit goes into it.
  const hint = rest.join(' ');
  if (!HINT_END_RE.test(hint)) return bad('hint');
  // It says so for no other row either: one of those is fine as long as it is no field
  // itself, and the first and last are still what they were.
  if (!HINT_ROWS_RE.test(hint)) {
    const [yes, no] = [rows.labels[0], rows.labels[rows.labels.length - 1]];
    const plainRow = PLAIN_ROW_RE.test(rows.labels[rows.cursor]);
    if (yes !== 'Yes' || no !== 'No' || !plainRow) return bad('field_open', 'amend');
  }

  const below = lines.slice(from, qTop);
  const note = below.some((l) => THIS_TOOL_RE.test(l)) ? '' : unwrap(below, 1, width);
  const result = (approval: ApprovalBox, seen: string[]): TerminalChoicePrompt => ({
    question,
    ...(approval.title ? { header: approval.title } : {}),
    options: options(rows.labels),
    multiSelect: false,
    approval: { ...approval, ...(note ? { note } : {}) },
    identity: fnv1a(seen.join('\n')),
    ...(Number.isFinite(width) ? { width } : {}),
    ...(position ? { position: Number(position) } : {}),
  });

  if (hidden) {
    // Its title and top rule are above the pane. A border on screen is not this box's.
    if (border >= 0) return bad('cut_under_border');
    if (rules.length < 1 || rules.length > 2) return bad('cut_rules');
    const at = rules.length === 2 ? rules[0] + 1 : 0;
    const body = styled.slice(at, dash);
    const kind = kindBelow(question, rows.labels, body, below);
    const command = boxText(body, undefined, 1);
    if (!kind || !command) return bad(kind ? 'cut_no_command' : 'cut_kind');
    // The first line may have lost its indentation to a trim.
    const seen = lines.slice(0, qTop);
    const top = seen.findIndex(Boolean);
    return result({ ...kind, command, hiddenLines: hidden }, [
      `↑ ${hidden}`,
      seen[top].trim(),
      ...seen.slice(top + 1),
    ]);
  }

  if (!title) return bad(border < 0 ? 'top_cut' : 'title');
  if (rules.length === 1 || rules.length > 2) return bad('rules');
  const detail = rules.length ? boxText(styled.slice(border + 2, rules[0]), undefined, 1) : '';
  const command = rules.length
    ? boxText(styled.slice(rules[0] + 1, dash), undefined, 1)
    : boxText(styled.slice(border + 2, qTop), undefined, 3);
  // Between its rules something is always shown: without it, this was not read right.
  if (rules.length && !command) return bad('no_command');
  return result({ title, ...(detail ? { detail } : {}), ...(command ? { command } : {}) }, [
    title,
    ...lines.slice(border + 2, qTop),
  ]);
}

/**
 * Identity of any other dialog Claude draws under a rule of its own: the text
 * between the rule and the rows (undefined when the rule is not on the capture).
 */
export function dialogIdentity(capture: string): string | undefined {
  const lines = plainLines(capture).map((l) => l.trimEnd());
  const border = lastOf(lines, BORDER_RE);
  const row = lastOf(lines, /^ {0,2}[❯ ]? ?1\. \S/);
  return border >= 0 && row > border + 1
    ? fnv1a(lines.slice(border + 1, row).join('\n'))
    : undefined;
}

/**
 * The tools a permission box is for, when the box alone says so for certain (empty =
 * it does not). An MCP box shows a title that its server chose: "notes — Add Note" may
 * well be delete_note. Of a box without its top only what Claude Code itself writes
 * below it counts ("make this edit to a.txt"); that one is a shell command is a guess.
 */
export function toolsForBox(box: ApprovalBox): string[] {
  const title = box.title ?? '';
  if (/^Tool use(?: ·|$)/.test(title)) {
    const detail = box.detail ?? '';
    const search =
      !box.hiddenLines &&
      /^Claude wants to search the web for: /.test(detail) &&
      !/\(MCP\)/.test(detail) &&
      /^Web Search\("/.test(box.command ?? '');
    return search ? ['WebSearch'] : [];
  }
  const tools = BOX_TOOLS.find(([re]) => re.test(title))?.[1] ?? [];
  return box.hiddenLines && tools.includes('Bash') ? [] : tools;
}
