/**
 * A box that was recognized as a prompt but could not be read: its visible text for
 * the card, and what the log may say about it. Display and diagnosis only: nothing
 * here makes such a box answerable.
 */
import { fnv1a } from '../../herald/text';
import { APPROVAL_TEXT_MAX, unreadableSource } from '../../pending-prompt';
import type { TerminalChoicePrompt } from '../../types';
import { BORDER_RE, DASHED_RE, lastOf, plainLines } from './auto-mode-box';

const CHAT_ROW_RE = /^[❯ ] (?:\d{1,2}\. )?Chat about this\s*$/;
const ROW_RE = /^ {0,4}[❯↑↓ ] ?(\d{1,2})\. \S/;
const MORE_LINES_RE = /^ *↑ (\d+) more lines?\b/;
const ASKS_RE = /^ {0,3}(?:Do you want to|Would you like to)\b/;
/** The prompt box's top rule with the session's name in it, below a permission box. */
const NAMED_RULE_RE = /^─{4,} \S.* ─+$/;
/** Lines of the older question box that start in column 0. */
const OLD_BOX_RE = /^(?:❯ \d{1,2}\. |❯ {5}\S|← |Enter to |Ready to submit|Review your|⚠ |cancel$)/;
const RULE_CHARS_RE = /^[─▔╌\s]+$/;
/** What a terminal or a browser would act on instead of showing it. */
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Conversation starts in column 0 ("●", "❯ text") or hangs below it ("⎿"); a box does not. */
const isConversation = (l: string): boolean =>
  /^ {2}⎿/.test(l) || (/^\S/.test(l) && !RULE_CHARS_RE.test(l) && !OLD_BOX_RE.test(l));

/** Where the box starts, and whether that is its real top. With doubt: later. */
function boxStart(lines: string[]): { at: number; top: boolean } {
  let border = lines.length - 1;
  // The older question box draws a second rule above its last row.
  while (border >= 0 && !(BORDER_RE.test(lines[border]) && !CHAT_ROW_RE.test(lines[border + 1])))
    border--;
  const said = lines.map(isConversation).lastIndexOf(true);
  if (border > said) return { at: border + 1, top: true };

  const dash = lines.findIndex((l, i) => i > said && DASHED_RE.test(l));
  // The box fills the screen: Claude Code says so, or draws its rule with nothing else above.
  if (said < 0 && (dash >= 0 || lines.some((l) => MORE_LINES_RE.test(l))))
    return { at: 0, top: false };
  if (dash >= 0) return { at: dash, top: false };
  const asks = lastOf(lines, ASKS_RE);
  if (asks > said) return { at: asks, top: false };
  // Only the rows and the paragraph right above them are surely the box's.
  let at = lines.map((l) => ROW_RE.exec(l)?.[1] === '1').lastIndexOf(true);
  if (at < 0) at = lines.findIndex((l, i) => i > said && ROW_RE.test(l));
  if (at <= said) return { at: lines.length, top: false };
  while (at - 1 > said && !lines[at - 1].trim()) at--;
  while (at - 1 > said && lines[at - 1].trim()) at--;
  return { at, top: false };
}

function boxLines(screen: string): { lines: string[]; top: boolean } {
  const lines = plainLines(screen).map((l) => l.replace(CONTROL_RE, '').trimEnd());
  while (lines.length && (!lines[lines.length - 1] || NAMED_RULE_RE.test(lines[lines.length - 1])))
    lines.pop();
  const { at, top } = boxStart(lines);
  return { lines: lines.slice(at), top };
}

export interface VisibleBox {
  visibleText: string;
  topMayBeMissing?: boolean;
}

/**
 * The box's own text on a capture of the visible screen (no scrollback: above a box that
 * is cut off there may be conversation). Too long: its end, where the question is.
 */
export function visibleBoxText(screen: string, max = APPROVAL_TEXT_MAX): VisibleBox | null {
  const { lines, top } = boxLines(screen);
  let text = lines.join('\n').replace(/^(?:[ \t]*\n)+/, '');
  if (!text.trim()) return null;
  let whole = top && !lines.some((l) => MORE_LINES_RE.test(l));
  if (text.length > max) {
    text = text.slice(-max);
    // Whole lines, unless one line is all there is.
    text = text.slice(text.indexOf('\n') + 1);
    whole = false;
  }
  return { visibleText: text, ...(whole ? {} : { topMayBeMissing: true }) };
}

/** What the log says about an unreadable box: numbers and codes, never its text. */
export interface UnreadableFacts {
  kind: string;
  reason: string;
  hiddenLines: number;
  rows: number;
  /** The same for as long as it is the same prompt, whatever its cursor or fields do. */
  key: string;
}

export function unreadableFacts(box: TerminalChoicePrompt, pane: string): UnreadableFacts {
  const { lines } = boxLines(pane);
  const kind = unreadableSource(box) ?? 'none';
  const reason = box.unreadableReason ?? 'unknown';
  const first = lines.map((l) => ROW_RE.exec(l)?.[1] === '1').lastIndexOf(true);
  const about = lines
    .slice(0, Math.max(first, 0))
    .join('\n')
    .replace(/\bin\s+\d+:\d\d\b/, '');
  return {
    kind,
    reason,
    hiddenLines: Number(lines.map((l) => MORE_LINES_RE.exec(l)?.[1]).find(Boolean) ?? 0),
    rows: lines.slice(Math.max(first, 0)).filter((l) => ROW_RE.test(l)).length,
    key: `${kind}|${reason}|${fnv1a(about)}`,
  };
}
