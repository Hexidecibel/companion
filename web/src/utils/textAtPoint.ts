/**
 * "What is under the finger" for a chat message.
 *
 * The rendered message is flattened once into plain text (`snapshotText`), and
 * everything else works on offsets into that text: the token at a point, and
 * the part the "Select text" sheet selects. So a token may span several text
 * nodes, and the right one of several equal tokens is selected.
 */
import { URL_PATTERN_SOURCE, cleanUrl, ensureProtocol } from './urls';

export interface TextRange { start: number; end: number }

/** An element that is copied as a whole. */
interface Atom extends TextRange {
  el: Element;
  /** Everything the element put into the text; start/end is the part that is its value. */
  from: number;
  to: number;
}

export interface TextSnapshot {
  text: string;
  nodes: { node: Text; start: number }[];
  atoms: Atom[];
}

export interface Token extends TextRange {
  /** What gets copied. */
  value: string;
  /** Set when it can be opened. */
  href?: string;
}

export interface Press {
  /** The whole message as plain text. */
  text: string;
  token: Token | null;
  /** The line of a code block, diff or file, when it says more than the token. */
  codeLine: string | null;
  /** The whole code block. */
  codeBlock: { text: string; label: string } | null;
  /** What to select in `text`. */
  select: TextRange | null;
}

const ATOM = 'a[href], code, .md-file-link';
/** Preformatted text that is code (a message shown as typed is a <pre> too). */
const CODE_BLOCK = 'pre:not(.msg-content)';
/** Files and diffs: one element per line. */
const CODE_LINE = '.file-viewer-line-content, .file-viewer-diff-line, .tool-card-diff-line';
const OPTION = '.live-auq-option, .msg-option-btn';
const SKIP = [
  `button:not(${OPTION})`, 'script', 'style', 'time', '[aria-hidden="true"]', '.link-pill-icon', '.md-code-header',
  '.option-key-hint', '.file-viewer-line-num', '.file-viewer-truncated', '.tool-card-section-header', '.system-notification-link',
].join(', ');
/** Blocks and the line breaks around them. */
const BLOCK_BREAKS: Record<string, number> = {
  P: 2, H1: 2, H2: 2, H3: 2, H4: 2, H5: 2, H6: 2, PRE: 2, UL: 2, OL: 2, BLOCKQUOTE: 2, TABLE: 2, HR: 2,
};

/** The message as it reads on screen: no markdown marks, links written out in full. */
export function snapshotText(root: Element): TextSnapshot {
  let text = '';
  let breaks = 0;
  const nodes: TextSnapshot['nodes'] = [];
  const atoms: Atom[] = [];

  const emit = (s: string): number => {
    if (breaks && text) text += '\n'.repeat(breaks);
    breaks = 0;
    const at = text.length;
    text += s;
    return at;
  };

  const walk = (node: Node, pre: boolean): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const data = (node as Text).data;
      // Same length, so offsets in the node stay offsets in the text.
      if (data) nodes.push({ node: node as Text, start: emit(pre ? data : data.replace(/[\n\t]/g, ' ')) });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el.matches(SKIP)) return;
    const tag = el.tagName;
    if (tag === 'BR') { emit('\n'); return; }
    if (tag === 'INPUT') { emit((el as HTMLInputElement).checked ? '[x] ' : '[ ] '); return; }

    const style = getComputedStyle(el);
    const cell = tag === 'TD' || tag === 'TH';
    // Side by side on screen: a space between them, not a new line.
    const inRow = el !== root && isRow(el.parentElement);
    const around = el === root || inRow || cell ? 0 : BLOCK_BREAKS[tag] ?? (/^(inline|none|contents|$)/.test(style.display) ? 0 : 1);
    breaks = Math.max(breaks, around);
    if (inRow && !breaks && text && !/\s$/.test(text)) emit(' ');
    if (el.matches(CODE_LINE) && el.textContent === '\n') {
      emit('');
      breaks = 1;
      return;
    }
    const inPre = tag === 'PRE' || (style.whiteSpace ? /^(pre|break-spaces)/.test(style.whiteSpace) : pre);
    const children = () => el.childNodes.forEach((c) => walk(c, inPre));

    if (tag === 'LI' && !el.classList.contains('md-task-item')) {
      const list = el.parentElement;
      emit(list?.tagName === 'OL' ? `${Array.from(list.children).indexOf(el) + 1}. ` : '\u2022 ');
    } else if (cell && el.previousElementSibling) {
      emit('\t');
    }

    if (el.matches(ATOM) && !(tag === 'CODE' && el.closest(CODE_BLOCK))) {
      const from = emit('');
      const atom: Atom = { el, from, to: from, start: from, end: from };
      atoms.push(atom);
      if (el.classList.contains('link-pill')) {
        // The pill only shows the site; its title is the link as it was written.
        emit(el.getAttribute('title') || el.getAttribute('href')!);
      } else {
        children();
        const href = tag === 'A' ? el.getAttribute('href')! : el.getAttribute('data-path');
        if (href && text.slice(from) !== href) {
          emit(' (');
          atom.start = text.length;
          emit(href);
          atom.end = text.length;
          emit(')');
        }
      }
      atom.to = text.length;
      if (atom.end === from) atom.end = atom.to;
    } else {
      children();
    }
    breaks = Math.max(breaks, around);
  };

  walk(root, false);
  return { text, nodes, atoms };
}

function isRow(el: Element | null): boolean {
  if (!el) return false;
  const { display, flexDirection } = getComputedStyle(el);
  return /flex$/.test(display) && !flexDirection.startsWith('column');
}

const HARD_BREAK = /[\s"\u201c\u201d\u00ab\u00bb<>|`()[\]{};\u2026\u2014\u3001\u3002\uff0c]/;
const LEADING = /^(?:[*'\u2018\u2019,:!?\u00a1\u00bf]|~~|\.(?![\w./]))+/;
const TRAILING = /(?:[*'\u2018\u2019,:!?.]|~~)+$/;
const URL_QUOTES = /["'\u201d\u2019]+$/;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
/** Longer runs (base64, minified code) are taken whole: the patterns get slow on them. */
const MAX_RUN = 4096;

interface TokenOptions {
  /** The token may not reach outside these. */
  min?: number;
  max?: number;
  /** Text with its markdown marks still in it: `code` counts as one token. */
  raw?: boolean;
}

/** The whole token around the character at `at`, or just before it (a caret sits between two). */
export function tokenAt(text: string, at: number, { min = 0, max = text.length, raw = false }: TokenOptions = {}): Token | null {
  return tokenOn(text, at, min, max, raw) ?? tokenOn(text, at - 1, min, max, raw);
}

function tokenOn(text: string, i: number, min: number, max: number, raw: boolean): Token | null {
  if (i < min || i >= max || /\s/.test(text[i])) return null;

  const token = (start: number, end: number, href?: string): Token | null =>
    start < end ? { value: text.slice(start, end), start, end, ...(href ? { href } : {}) } : null;

  let start = i;
  let end = i + 1;
  while (start > min && !/\s/.test(text[start - 1])) start--;
  while (end < max && !/\s/.test(text[end])) end++;
  const run = text.slice(start, end);
  if (run.length > MAX_RUN) return token(start, end);

  for (const m of run.matchAll(new RegExp(URL_PATTERN_SOURCE, 'g'))) {
    const cleaned = cleanUrl(m[0]);
    const url = cleanUrl(cleaned.url.replace(URL_QUOTES, '')).url;
    const s = start + m.index! + cleaned.prefix.length;
    if (url && i >= s && i <= s + url.length) return token(s, s + url.length, ensureProtocol(url));
  }

  if (raw) {
    const code = codeSpanAt(text, i, min, max);
    if (code) return token(code.start, code.end);
  }

  for (const m of run.matchAll(EMAIL)) {
    const s = start + m.index!;
    const e = s + m[0].replace(/[.-]+$/, '').length;
    if (i >= s && i <= e) return token(s, e);
  }

  // A plain run: a path, a code, a word. Cut at quotes and brackets ...
  if (splitsAt(text, i)) return null;
  let s = i;
  let e = i + 1;
  while (s > start && !splitsAt(text, s - 1)) s--;
  while (e < end && !splitsAt(text, e)) e++;
  // ... and drop the punctuation around it.
  s += LEADING.exec(text.slice(s, e))?.[0].length ?? 0;
  e -= TRAILING.exec(text.slice(s, e))?.[0].length ?? 0;
  if (raw && /^_[^_].*[^_]_$|^_[^_]_$/.test(text.slice(s, e))) { s++; e--; }
  return /[\p{L}\p{N}]/u.test(text.slice(s, e)) ? token(s, e) : null;
}

/** Does the character at `i` end a plain token? */
function splitsAt(text: string, i: number): boolean {
  const c = text[i];
  if (HARD_BREAK.test(c)) return true;
  const prev = text[i - 1] ?? '';
  const next = text[i + 1] ?? '';
  // Bold marks in text that is shown with its markdown.
  if (c === '*') return prev === '*' || next === '*';
  // 1,234 stays whole.
  if (c === ',') return !(/\d/.test(prev) && /\d/.test(next));
  // KEY=value is two things; the end of "YWJj==" is not.
  if (c === '=') return /[\w-]/.test(prev) && (/["'`]/.test(next) ? /\S/.test(text[i + 2] ?? '') : /[^\s=)\]},;]/.test(next));
  return false;
}

/** The inside of a `code span` on this line around `i`. */
function codeSpanAt(text: string, i: number, min: number, max: number): TextRange | null {
  const lineStart = Math.max(min, i > 0 ? text.lastIndexOf('\n', i - 1) + 1 : 0);
  const nl = text.indexOf('\n', i);
  const lineEnd = Math.min(max, nl < 0 ? max : nl);
  for (const m of text.slice(lineStart, lineEnd).matchAll(/(`+)([^`]+)\1/g)) {
    const s = lineStart + m.index!;
    if (i < s) return null;
    if (i < s + m[0].length) return { start: s + m[1].length, end: s + m[1].length + m[2].length };
  }
  return null;
}

/** The text position under a point; null where the browser cannot tell. */
export function caretAtPoint(x: number, y: number): { node: Text; offset: number } | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  let node: Node | undefined;
  let offset = 0;
  if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y);
    node = p?.offsetNode;
    offset = p?.offset ?? 0;
  } else if (doc.caretRangeFromPoint) {
    const r = doc.caretRangeFromPoint(x, y);
    node = r?.startContainer;
    offset = r?.startOffset ?? 0;
  }
  return node?.nodeType === Node.TEXT_NODE ? { node: node as Text, offset } : null;
}

/** A finger may miss the letters by this much (px). */
const SLOP = 8;

function near(rects: Iterable<DOMRect>, x: number, y: number, anyX = false): boolean {
  for (const r of rects) {
    if (y >= r.top - SLOP && y <= r.bottom + SLOP && (anyX || (x >= r.left - SLOP && x <= r.right + SLOP))) return true;
  }
  return false;
}

/** The caret snaps to the nearest text even from blank space: was the text itself hit? */
function rangeHit(snap: TextSnapshot, { start, end }: TextRange, x: number, y: number, anyX = false): boolean {
  return snap.nodes.some(({ node, start: at }) => {
    const s = Math.max(start - at, 0);
    const e = Math.min(end - at, node.length);
    if (s >= e) return false;
    const range = document.createRange();
    range.setStart(node, s);
    range.setEnd(node, e);
    // No layout (jsdom): nothing to check against.
    return !range.getClientRects || near(Array.from(range.getClientRects()), x, y, anyX);
  });
}

/** What a press at a point of the message `root` is on. */
export function pressAt(root: Element, target: Element, x: number, y: number): Press {
  const snap = snapshotText(root);
  // What is there now: a live message may have moved since the finger went down.
  const hit = document.elementFromPoint?.(x, y);
  const el = hit && root.contains(hit) ? hit : target;
  const caret = caretAtPoint(x, y);
  const piece = caret ? snap.nodes.find((n) => n.node === caret.node) : undefined;
  const caretEl = piece?.node.parentElement ?? null;

  const none: Press = { text: snap.text, token: null, codeLine: null, codeBlock: null, select: null };

  const inRoot = (found: Element | null) => (found && root.contains(found) ? found : null);
  const pre = inRoot(el.closest(CODE_BLOCK));
  const codeEl = pre ? pre.querySelector('code') ?? pre : inRoot(el.closest(CODE_LINE)) ?? inRoot(caretEl?.closest(CODE_LINE) ?? null);
  if (codeEl) {
    const code = pre ? codeEl.textContent ?? '' : '';
    const press: Press = {
      ...none,
      codeBlock: code.trim() ? { text: code, label: pre?.getAttribute('data-copy-label') || 'Copy code block' } : null,
    };
    if (!caret || !piece || !codeEl.contains(caret.node)) return press;
    const inside = snap.nodes.filter((n) => codeEl.contains(n.node));
    const last = inside[inside.length - 1];
    const min = inside[0].start;
    const max = last.start + last.node.length;
    const at = piece.start + caret.offset;
    const found = tokenAt(snap.text, at, { min, max });
    if (found && rangeHit(snap, found, x, y)) press.token = found;

    const lineStart = Math.max(min, at > 0 ? snap.text.lastIndexOf('\n', at - 1) + 1 : 0);
    const nl = snap.text.indexOf('\n', at);
    const lineEnd = nl < 0 ? max : Math.min(max, nl);
    const raw = snap.text.slice(lineStart, lineEnd);
    const line = raw.trim();
    const start = lineStart + raw.length - raw.trimStart().length;
    const range = { start, end: start + line.length };
    if (line && rangeHit(snap, range, x, y, true)) {
      if (line !== press.token?.value && line !== code.trim()) press.codeLine = line;
      press.select = press.token ?? range;
    }
    return press;
  }

  // "src/a.ts:42": the file is a link of its own, the line number follows it.
  const lineAfter = (a: Atom) => (a.el.matches('.md-file-link') && a.start === a.from ? /^(?::\d+){1,2}/.exec(snap.text.slice(a.to))?.[0].length ?? 0 : 0);
  const atomOf = (from: Element | null) => {
    const link = from?.closest('a[href]');
    const found = link ?? from?.closest(ATOM);
    return found && root.contains(found) ? found : null;
  };
  let whole = atomOf(el);
  if (!whole) {
    const nearby = atomOf(caretEl);
    if (nearby && (!nearby.getClientRects || near(Array.from(nearby.getClientRects()), x, y))) whole = nearby;
  }
  if (!whole && caret && piece) {
    const at = piece.start + caret.offset;
    const before = snap.atoms.find((a) => at >= a.to && at <= a.to + lineAfter(a) && lineAfter(a) > 0);
    if (before && rangeHit(snap, { start: before.to, end: before.to + lineAfter(before) }, x, y)) whole = before.el;
  }
  if (whole) {
    const atom = snap.atoms.find((a) => a.el === whole);
    const start = atom?.start ?? 0;
    const end = atom ? atom.end + lineAfter(atom) : 0;
    const href = whole.tagName === 'A' ? cleanUrl(whole.getAttribute('href')!).url : undefined;
    const value = href ?? snap.text.slice(start, end);
    if (!value.trim()) return none;
    return { ...none, token: { value, start, end, ...(href ? { href } : {}) }, select: atom ? { start, end } : null };
  }

  if (!caret || !piece) return none;
  const pieceEnd = piece.start + piece.node.length;
  const found = tokenAt(snap.text, piece.start + caret.offset, {
    min: Math.max(0, ...snap.atoms.filter((a) => a.to <= piece.start).map((a) => a.to)),
    max: Math.min(snap.text.length, ...snap.atoms.filter((a) => a.from >= pieceEnd).map((a) => a.from)),
    raw: !!caretEl?.closest('.msg-content'),
  });
  if (!found || !rangeHit(snap, found, x, y)) return none;
  return { ...none, token: found, select: { start: found.start, end: found.end } };
}

/** One line for a menu, cut to `max` characters. */
export function previewText(text: string, max = 36): string {
  const chars = Array.from(text.slice(0, max * 4).replace(/\s+/g, ' ').trim());
  return chars.length > max || text.length > max * 4 ? `${chars.slice(0, max - 1).join('')}\u2026` : chars.join('');
}
