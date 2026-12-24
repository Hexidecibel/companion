/**
 * "Run anyway?": what Claude Code (since 2.1.357) offers after auto mode blocked a
 * command. A banner directly above the prompt box, not a dialog:
 *
 *   ╭ Run anyway? Auto mode blocked it: Destructive or Unwanted Actions
 *   │ Claude says: Run the force push ...
 *   │ git push --force origin main
 *   ╰ ctrl+x y this session · ctrl+x o once · ctrl+x d deny · Learn more
 *
 * The first key can read "always" too, a long title wraps onto "│" lines, and
 * a narrow terminal drops keys from the end (seen on 2.1.358).
 *
 *   ─────────────────────────
 *   ❯
 *
 * The session is idle and takes messages as usual, so this is no pending
 * prompt. Companion only shows it and never presses its keys.
 *
 * The command is hostile text. Claude Code draws the frame in column 0 and
 * every command line behind "│ "; the conversation (answers, command output,
 * quoted text) is indented. So only a whole frame in column 0 that ends right
 * above the prompt box counts.
 */
import { stripAnsi } from '../../prompt-guard';
import { findPromptBox } from '../../background-work';
import type { RunAnywayNotice } from '../../types';

const TOP_RE = /^╭ Run anyway\? Auto mode blocked it\b/;
const SIDE_RE = /^│(?: |$)/;
const BOTTOM_RE = /^╰ \S.* (?:this session|always) · \S.* once(?: · \S.* deny\b.*)?$/;
/** The description Claude gave the call: gray, while the command has the default colour. */
const SAYS_RE = /^│ Claude says: /;
// eslint-disable-next-line no-control-regex
const DEFAULT_COLOUR_RE = /│\s*\x1b\[(?:0|39)?m/;
/** Blank lines between the banner and the prompt box. */
const MAX_GAP = 2;

export function parseRunAnyway(capture: string): RunAnywayNotice | null {
  if (!capture) return null;
  const raw = capture.replace(/\r/g, '').split('\n');
  const plain = raw.map(stripAnsi);
  const box = findPromptBox(plain);
  if (!box) return null;
  let i = box.top - 1;
  while (i >= 0 && box.top - i <= MAX_GAP && !plain[i].trim()) i--;
  if (i < 0 || !BOTTOM_RE.test(plain[i])) return null;
  const bottom = i--;
  while (i >= 0 && SIDE_RE.test(plain[i])) i--;
  if (i < 0 || i === bottom - 1 || !TOP_RE.test(plain[i])) return null;

  // Rows before the command: the rest of a wrapped title, then what Claude says.
  // Without colours only a "Claude says" on the first row is surely not part of
  // the command; any other row is shown rather than hidden.
  const coloured = raw.slice(i, bottom + 1).some((l) => l.includes('\x1b['));
  let from = i + 1;
  for (let k = from; k + 1 < bottom && (coloured || k === from); k++) {
    if (!SAYS_RE.test(plain[k]) || DEFAULT_COLOUR_RE.test(raw[k])) continue;
    from = k + 1;
    while (coloured && from + 1 < bottom && !DEFAULT_COLOUR_RE.test(raw[from])) from++;
    break;
  }
  const command = plain
    .slice(from, bottom)
    .map((l) => l.slice(2).trimEnd())
    .join('\n')
    .trim();
  return command ? { command } : null;
}
