/** Reading a tmux pane capture (ANSI kept): plain text, column widths, colours. */

// eslint-disable-next-line no-control-regex
const ANSI_CSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const ANSI_OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
export function stripAnsi(s: string): string {
  return s.replace(ANSI_OSC, '').replace(ANSI_CSI, '');
}

/** Terminal columns a string takes (wide East Asian characters and emoji count 2). */
export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      cp === 0 ||
      (cp >= 0x300 && cp <= 0x36f) ||
      cp === 0x200d ||
      (cp >= 0xfe00 && cp <= 0xfe0f)
    ) {
      continue;
    }
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe4f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd);
    w += wide ? 2 : 1;
  }
  return w;
}

/** One character of a capture with its column and colours. */
export interface Cell {
  ch: string;
  col: number;
  /** SGR foreground as text ('default', '38;5;248', '... dim'). */
  fg: string;
  /** Drawn on a background colour or in reverse video. */
  hl: boolean;
}

export interface StyledLine {
  /** Plain text, trailing blanks cut. */
  text: string;
  cells: Cell[];
  /** The capture has no colours at all: nothing can be told from them. */
  plain?: boolean;
}

/**
 * A capture as styled lines. tmux carries the colour state over line ends, so
 * the whole capture is read in one go.
 */
export function styledLines(capture: string): StyledLine[] {
  let fg = 'default';
  let dim = false;
  let bg = false;
  let reverse = false;
  const sgr = (params: string): void => {
    const codes = params === '' ? [0] : params.split(/[;:]/).map((c) => parseInt(c, 10) || 0);
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) {
        fg = 'default';
        dim = bg = reverse = false;
      } else if (c === 2) dim = true;
      else if (c === 22) dim = false;
      else if (c === 7) reverse = true;
      else if (c === 27) reverse = false;
      else if (c === 39) fg = 'default';
      else if (c === 49) bg = false;
      else if ((c >= 30 && c <= 37) || (c >= 90 && c <= 97)) fg = String(c);
      else if ((c >= 40 && c <= 47) || (c >= 100 && c <= 107)) bg = true;
      else if (c === 38 || c === 48) {
        const n = codes[i + 1] === 5 ? 2 : 4;
        if (c === 38) fg = codes.slice(i, i + n + 1).join(';');
        else bg = true;
        i += n;
      }
    }
  };
  const plain = !capture.includes('\x1b');
  return capture
    .replace(/\r/g, '')
    .replace(ANSI_OSC, '')
    .split('\n')
    .map((raw) => {
      const cells: Cell[] = [];
      let col = 0;
      let last = 0;
      const put = (s: string): void => {
        for (const ch of s) {
          cells.push({ ch, col, fg: dim ? `${fg} dim` : fg, hl: bg || reverse });
          col += displayWidth(ch);
        }
      };
      for (const m of raw.matchAll(ANSI_CSI)) {
        put(raw.slice(last, m.index));
        last = m.index + m[0].length;
        if (m[0].endsWith('m')) sgr(m[0].slice(2, -1));
      }
      put(raw.slice(last));
      return {
        text: cells
          .map((c) => c.ch)
          .join('')
          .replace(/\s+$/, ''),
        cells,
        ...(plain ? { plain } : {}),
      };
    });
}

/**
 * Column after the "│ " Claude draws (dim) before each line of a part that has
 * several, or -1. A command may contain the character itself: that one is not
 * dim. `first`: the line may have lost its indentation to a trim.
 */
export function gutterAt(line: StyledLine, first = false): number {
  const m = (first ? /^ ?│(?: |$)/ : /^ │(?: |$)/).exec(line.text);
  if (!m) return -1;
  const bar = line.cells[m[0].indexOf('│')];
  return line.plain || bar.fg.endsWith(' dim') ? m[0].length : -1;
}

/**
 * Text of a box's part without the gutter, or without the columns it is
 * indented by (at most `max`). `texts` replaces the lines' own text.
 */
export function boxText(lines: StyledLine[], texts = lines.map((l) => l.text), max = 1): string {
  const cut = lines.map((l, i) => gutterAt(l, i === 0));
  const plain = texts.filter((t, i) => t.trim() && cut[i] < 0);
  const by = Math.min(max, ...plain.map((t) => t.length - t.trimStart().length));
  return texts
    .map((t, i) => t.slice(cut[i] >= 0 ? cut[i] : by).trimEnd())
    .join('\n')
    .replace(/^(?:[ \t]*\n)+|\s+$/g, '');
}
