/**
 * Claude Code's AskUserQuestion box as redrawn after 2.1.323 and by 2.1.355
 * (which release did it is not known; real captures:
 * auq-cc2.1.357-* and auq-cc2.1.358-* fixtures; keys: auq-driver.ts).
 *
 *   ────────────────────────────── (full pane width W, column 0)
 *     Ask · Header                  one question, or a tab bar (may wrap;
 *     Ask  Size ✔   Extras   Submit    the open tab is in reverse video)
 *
 *     Question text                 or, over several lines, each after "│ "
 *     ❯ 1. Label                    multi-select: "❯ 1. [ ] Label"
 *          Description              column 7 (multi-select 11); long labels
 *       2. Label                    wrap at the same column
 *       3. Type something else      the free-text row (typed text replaces it)
 *          Submit | Next            multi-select only, column 7
 *
 *     ↑/↓ to navigate · enter to select · esc to cancel     (wraps)
 *
 * The review (several questions) lists "Header:  answer" and offers
 * "1. Submit answers / 2. Cancel" under the same footer. Text stops at column
 * W-2. Claude replaces line breaks inside labels and descriptions with U+FFFD,
 * so an option cannot draw a line of its own; on a terminal that is too short
 * it scrolls the options ("↑ 6 more lines · +1 more option").
 *
 * What an option or the question quotes can look like any of this, so every
 * line must be where the layout puts it. One that is not makes the box
 * `unreadable`: no options, and the driver sends nothing.
 */
import type { ClaudeAuqState } from '../../types';
import type { ParsedAuqBox } from './auq-box';
import { displayWidth, styledLines, type StyledLine } from './pane-text';

const DIVIDER = /^─{10,}$/;
/** Plan mode names the plan file above the title. */
const PLANNING = /^ {2}Planning: \S/;
const TITLE = /^ {2}Ask(?: · | {2}\S)/;
const FOOTER = /^(?:↑\/↓|←\/→|enter|space|ctrl\+g|esc) .*\besc to cancel$/;
/** Digit in column 4: options never reach left of column 7, question text is after "│". */
const ROW = /^ {2}([❯ ]) (\d{1,2})\. (.*)$/;
const CHECKBOX = /^\[([ ✔])\] (.*)$/;
const SUBMIT_ROW = /^ {2}([❯ ]) {4}(Submit|Next)$/;
const PLACEHOLDER = 'Type something else';
const NOT_ANSWERED = 'Not answered';
/** A row, also one next to a scroll arrow. */
const CUT_ROW = /^ {2}[❯↑↓ ] \d{1,2}\. \S/;
/** Hints that only a question or its review has: a permission box says "confirm" or "amend". */
const QUESTION_HINT = /\benter to (?:select|submit)\b|\bctrl\+g to edit in\b/;
/** The lines a wrapped footer takes on a narrow terminal. */
const FOOTER_MAX_LINES = 5;

/** `why`: short code for the log. */
export function unreadableAuq(why: string): ParsedAuqBox {
  return {
    question: 'Claude is asking something this app cannot read. Answer it in the terminal.',
    options: [],
    multiSelect: false,
    auq: { screen: 'question', layout: 'ask', unreadable: true },
    unreadableReason: why,
  };
}

const indentOf = (s: string): number => s.length - s.trimStart().length;

/**
 * Lines Claude wrapped at column `edge`, joined again: nothing inside a word
 * too long for a line, a space between words, and (`breaks`) a line break
 * where the next word would still have fitted.
 */
function unwrap(parts: string[], left: number, edge: number, breaks = false): string {
  let out = parts[0] ?? '';
  for (let i = 1; i < parts.length; i++) {
    const next = parts[i];
    const end = left + displayWidth(parts[i - 1]);
    const word = /^\S*/.exec(next)![0];
    const across = /\S*$/.exec(out)![0] + word;
    if (
      word !== '' &&
      end + displayWidth([...next][0]) > edge &&
      displayWidth(across) > edge - left
    ) {
      out += next;
    } else if (breaks && (word === '' || end + 1 + displayWidth(word) <= edge)) {
      out += `\n${next}`;
    } else out += ` ${next}`;
  }
  return out;
}

/** Foreground of the first character at or after a column. */
function fgFrom(line: StyledLine, col: number): string | null {
  return line.cells.find((c) => c.col >= col && c.ch.trim() !== '')?.fg ?? null;
}

interface Row {
  cursor: boolean;
  /** Text after "1. " (and the checkbox). */
  text: string;
  checked: boolean;
  box: boolean;
  line: StyledLine;
  more: StyledLine[];
}

type Tabs = NonNullable<ClaudeAuqState['tabs']>;

/** Tab bar: " Label " cells two columns apart, " ✔" once answered, "Submit" last. */
function parseTabs(lines: StyledLine[]): { tabs: Tabs; active?: number } | null {
  const tabs: Tabs = [];
  let active: number | undefined;
  lines.forEach((l, i) => {
    const from = i === 0 ? '  Ask '.length : 0;
    const hl = l.cells.filter((c) => c.hl).map((c) => c.col);
    for (const m of l.text.slice(from).matchAll(/\S+(?: {1,2}\S+)*/g)) {
      const col = displayWidth(l.text.slice(0, from + m.index));
      if (hl.includes(col)) active = tabs.length;
      const answered = m[0].endsWith(' ✔');
      tabs.push({ label: answered ? m[0].slice(0, -2) : m[0], answered });
    }
  });
  const last = tabs.pop();
  if (!last || last.label !== 'Submit' || last.answered || tabs.length < 1) return null;
  return { tabs, ...(active !== undefined ? { active } : {}) };
}

/**
 * Line of the box's title. In plan mode the box opens with "Planning: <plan
 * file>" (wrapped as needed) and an empty line; otherwise with the title.
 */
function titleLine(lines: StyledLine[], top: number): number {
  let i = top + 1;
  if (!PLANNING.test(lines[i]?.text ?? '')) return i;
  while (i < lines.length && lines[i].text !== '') i++;
  return i + 1;
}

/** The Ask box at the bottom of a capture; null when there is none (or an older layout). */
export function parseAskBox(capture: string): ParsedAuqBox | null {
  const lines = styledLines(capture);
  let end = lines.length - 1;
  while (end >= 0 && lines[end].text === '') end--;
  if (end < 3) return null;

  let footTop = end;
  while (footTop > 0 && end - footTop < FOOTER_MAX_LINES && lines[footTop - 1].text !== '')
    footTop--;
  const footer = lines
    .slice(footTop, end + 1)
    .map((l) => l.text.trim())
    .join(' ');

  // Only the box's own rule starts in column 0 with nothing but the box under
  // it: once the box is gone, the prompt box (with its rules) is there again.
  let top = end;
  while (top >= 0 && !DIVIDER.test(lines[top].text)) top--;
  const title = titleLine(lines, top);
  if (top < 0 || !TITLE.test(lines[title]?.text ?? '')) {
    // The top of a tall box may be out of the capture: known by its rows together with
    // its key hints. A typed answer takes the place of "Type something else", and a
    // review has no such row, so neither may be needed to tell.
    const tail = lines.slice(Math.max(top + 1, 0), end + 1).map((l) => l.text);
    const footerLike = /\besc to\s+cancel$/.test(tail.slice(-3).join(' '));
    const row = tail.some((t) => CUT_ROW.test(t));
    const own =
      tail.some(
        (t) =>
          /^ {2}[❯↑↓ ] \d{1,2}\. (?:\[[ ✔]\] )?Type something else$/.test(t) ||
          /^ {2}[❯↑↓ ] \d{1,2}\. \[[ ✔]\] /.test(t) ||
          /^ {2}.*\bspace to toggle\b/.test(t)
      ) ||
      (row && QUESTION_HINT.test(footer));
    return footerLike && own ? unreadableAuq('top_cut') : null;
  }
  if (!FOOTER.test(footer)) return unreadableAuq('hint');
  const box = readBox(lines, top, title, footTop, footer);
  return typeof box === 'string' ? unreadableAuq(box) : box;
}

/** The box, or a short code: what of it is not where the layout puts it. */
function readBox(
  lines: StyledLine[],
  top: number,
  title: number,
  footTop: number,
  footer: string
): ParsedAuqBox | string {
  const width = displayWidth(lines[top].text);
  const edge = width - 2;
  const ansi = lines.slice(top).some((l) => l.cells.some((c) => c.fg !== 'default' || c.hl));

  let i = title;
  while (i < footTop && lines[i].text !== '') i++;
  const head = lines.slice(title, i);
  let header = '';
  let tabs: Tabs | undefined;
  let active: number | undefined;
  if (head[0].text.startsWith('  Ask · ')) {
    header = head
      .map((l, k) => (k === 0 ? l.text.slice('  Ask · '.length) : l.text).trim())
      .join(' ');
  } else {
    const bar = parseTabs(head);
    if (!bar) return 'tabs';
    tabs = bar.tabs;
    active = bar.active;
  }
  const body = lines.slice(i, footTop).filter((l) => l.text !== '');
  const base = { layout: 'ask' as const, width, footer };

  if (tabs && active === tabs.length) return readReview(body, tabs, edge, base);

  // The rows: from the last "1." on. A question may quote a list, options cannot.
  let first = body.length - 1;
  while (first >= 0 && ROW.exec(body[first].text)?.[2] !== '1') first--;
  if (first < 1) return 'rows';

  const rows: Row[] = [];
  let submit: { cursor: boolean; kind: 'Submit' | 'Next' } | null = null;
  const boxes = body.slice(first).filter((l) => ROW.test(l.text));
  const multi = boxes.every((l) => CHECKBOX.test(ROW.exec(l.text)![3]));
  const indent = multi ? 11 : 7;
  for (const line of body.slice(first)) {
    if (submit) return 'submit_row'; // nothing comes after Submit / Next
    const m = ROW.exec(line.text);
    if (m) {
      if (Number(m[2]) !== rows.length + 1) return 'row_order';
      const cb = multi ? CHECKBOX.exec(m[3])! : null;
      rows.push({
        cursor: m[1] === '❯',
        text: cb ? cb[2] : m[3],
        checked: cb?.[1] === '✔',
        box: !!cb,
        line,
        more: [],
      });
      continue;
    }
    const s = multi ? SUBMIT_ROW.exec(line.text) : null;
    if (s) submit = { cursor: s[1] === '❯', kind: s[2] as 'Submit' | 'Next' };
    else if (indentOf(line.text) >= indent) rows[rows.length - 1].more.push(line);
    else return 'layout';
  }
  if (rows.length < 2 || multi !== !!submit) return 'submit_row';
  // The footer names the keys: it must agree on what kind of question this is.
  if (/enter to (?:select|submit)/.test(footer) && multi) return 'hint_kind';
  if (/space to toggle|enter to confirm/.test(footer) && !multi) return 'hint_kind';
  if (rows.filter((r) => r.cursor).length + (submit?.cursor ? 1 : 0) !== 1) return 'cursor';

  // Question: "  text", or every line after "  │ ".
  const q = body.slice(0, first).map((l) => l.text);
  const barred = q.every((l) => /^ {2}│(?: |$)/.test(l));
  if (!barred && (q.length !== 1 || !q[0].startsWith('  '))) return 'question';
  const question = unwrap(
    q.map((l) => (barred ? l.slice(4) : l.trim())),
    barred ? 4 : 2,
    edge,
    true
  );

  const cursorFg = lines
    .slice(top, footTop)
    .flatMap((l) => l.cells.filter((c) => c.col === 2 && c.ch === '❯'))[0]?.fg;
  const open = active ?? tabs?.findIndex((t) => !t.answered) ?? 0;
  /** The answer given before (back on an answered question) ends in a check of its own colour. */
  const cutChosen = (text: string, l: StyledLine): string | null => {
    if (!tabs || multi || !text.endsWith('✔') || !tabs[Math.max(open, 0)]?.answered) return null;
    const mark = l.cells.filter((c) => c.ch === '✔').pop();
    if (ansi && (!mark || /^default/.test(mark.fg) || mark.fg === cursorFg)) return null;
    return text.replace(/\s*✔$/, '');
  };

  const options: ParsedAuqBox['options'] = [];
  for (const r of rows.slice(0, -1)) {
    // Descriptions have the colour of the row number, labels another one.
    const numberFg = fgFrom(r.line, 4);
    const byColour = ansi && numberFg !== fgFrom(r.line, indent);
    const label = [r.text];
    const desc: string[] = [];
    for (const l of r.more) {
      const text = l.text.trim();
      const prev = indent + displayWidth(label[label.length - 1]);
      const isLabel = byColour
        ? fgFrom(l, indent) !== numberFg
        : desc.length === 0 && prev + 1 + displayWidth(/^\S*/.exec(text)![0]) > edge;
      if (isLabel && desc.length) return 'label';
      (isLabel ? label : desc).push(text);
    }
    const drawn = unwrap(label, indent, edge);
    const chosen = cutChosen(drawn, r.more[label.length - 2] ?? r.line);
    options.push({
      label: chosen ?? drawn,
      ...(desc.length ? { description: unwrap(desc, indent, edge) } : {}),
      ...(multi || chosen !== null ? { selected: multi ? r.checked : true } : {}),
    });
  }

  const other = rows[rows.length - 1];
  const numberFg = fgFrom(other.line, 4);
  // A description under it would make it an ordinary option.
  if (ansi && other.more.some((l) => fgFrom(l, indent) === numberFg)) return 'other_row';
  // Given as the answer before: the check is right of the text, on its first line.
  const unmarked = cutChosen(other.text, other.line);
  // The text field keeps a column free for its cursor.
  const room = (other.cursor ? 1 : 0) + (unmarked !== null ? 2 : 0);
  const otherText = unwrap(
    [unmarked ?? other.text, ...other.more.map((l) => l.text.trim())],
    indent,
    edge - room
  );

  const auq: ClaudeAuqState = { screen: 'question', ...base };
  if (tabs) {
    auq.tabs = tabs;
    auq.activeTab = Math.max(open, 0);
    auq.activeTabKnown = active !== undefined;
  }
  auq.other = {
    number: rows.length,
    ...(otherText === PLACEHOLDER ? {} : { text: otherText }),
    ...(multi ? { checked: other.checked } : {}),
  };
  if (submit) auq.submitRow = submit.kind;
  auq.cursor = submit?.cursor ? 'submit' : rows.findIndex((r) => r.cursor);
  if (other.cursor) auq.textMode = true;
  const headerText = tabs ? tabs[auq.activeTab!].label : header;
  return {
    question,
    ...(headerText ? { header: headerText } : {}),
    options,
    multiSelect: multi,
    auq,
  };
}

/** "Header:  answer" per question (answers in one column), then Submit answers / Cancel. */
function readReview(
  body: StyledLine[],
  tabs: Tabs,
  edge: number,
  base: Pick<ClaudeAuqState, 'layout' | 'width' | 'footer'>
): ParsedAuqBox | string {
  const rows = body.slice(-2).map((l) => ROW.exec(l.text));
  if (rows[0]?.[2] !== '1' || rows[0][3] !== 'Submit answers') return 'review_rows';
  if (rows[1]?.[2] !== '2' || rows[1][3] !== 'Cancel') return 'review_rows';
  const cursor = rows.findIndex((r) => r![1] === '❯');
  if (cursor < 0) return 'cursor';

  const pairs: Array<{ question: string; parts: string[] }> = [];
  const fixed: Tabs = [];
  let col = -1;
  for (const { text } of body.slice(0, -2)) {
    const t = tabs[pairs.length];
    // A header that itself ends in a check looked like an answered tab.
    const label = [t?.label, `${t?.label} ✔`].find((l) => t && text.startsWith(`  ${l}: `));
    if (label !== undefined) {
      const answer = text.slice(label.length + 3).trimStart();
      if (col < 0) col = displayWidth(text.slice(0, text.length - answer.length));
      pairs.push({ question: label, parts: [answer] });
      fixed.push({ label, answered: answer !== NOT_ANSWERED && t.answered });
    } else if (pairs.length && indentOf(text) >= col) {
      pairs[pairs.length - 1].parts.push(text.trim());
    } else return 'review_answers';
  }
  if (pairs.length !== tabs.length) return 'review_answers';
  return {
    question: 'Ready to submit your answers?',
    header: 'Review your answers',
    options: [{ label: 'Submit answers' }, { label: 'Cancel' }],
    multiSelect: false,
    auq: {
      screen: 'review',
      ...base,
      review: pairs.map((p) => ({ question: p.question, answer: unwrap(p.parts, col, edge) })),
      ...(fixed.some((t) => !t.answered) ? { incomplete: true } : {}),
      tabs: fixed,
      activeTab: tabs.length,
      activeTabKnown: true,
      cursor,
    },
  };
}
