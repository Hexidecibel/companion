/**
 * Getting user-sized text into a tmux pane.
 *
 * One tmux client command, with all of its argv, must fit in a single tmux
 * IPC message (about 16 KB); past that tmux answers "command too long". So
 * literal text (`send-keys -l`) goes in chunks well under that limit, and
 * paste buffers are staged with `load-buffer -` from stdin (no size limit).
 */

/** Max UTF-8 bytes of text per `send-keys -l` call. */
export const TMUX_TEXT_CHUNK_BYTES = 4096;

const NEWLINE = /[\n\r]/;
const SPACE = /\s/;

/**
 * Split text into pieces of at most `maxBytes` UTF-8 bytes each. Never splits
 * a code point (so never a surrogate pair or a multi-byte character); cuts
 * after the last line break in the piece when that keeps at least half of it,
 * else after the last whitespace, else at the byte limit. Joining the pieces
 * gives the text back. Empty text is one empty piece.
 */
export function chunkUtf8(text: string, maxBytes: number = TMUX_TEXT_CHUNK_BYTES): string[] {
  if (maxBytes < 4) throw new Error('chunkUtf8: maxBytes must be at least 4');
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return [text];

  const out: string[] = [];
  let cur = '';
  let curBytes = 0;
  // Cut positions (string index into `cur`, and the bytes before it).
  let nl = -1;
  let nlBytes = 0;
  let sp = -1;
  let spBytes = 0;

  for (const cp of text) {
    const b = Buffer.byteLength(cp, 'utf8');
    while (curBytes + b > maxBytes) {
      let cut = cur.length;
      let cutBytes = curBytes;
      if (nl > 0 && nlBytes * 2 >= maxBytes) {
        cut = nl;
        cutBytes = nlBytes;
      } else if (sp > 0) {
        cut = sp;
        cutBytes = spBytes;
      }
      out.push(cur.slice(0, cut));
      cur = cur.slice(cut);
      curBytes -= cutBytes;
      nl = -1;
      sp = -1;
      // The carried tail may itself hold break points; rescan it (short).
      let acc = 0;
      let i = 0;
      for (const c of cur) {
        acc += Buffer.byteLength(c, 'utf8');
        i += c.length;
        if (NEWLINE.test(c)) {
          nl = i;
          nlBytes = acc;
        }
        if (SPACE.test(c)) {
          sp = i;
          spBytes = acc;
        }
      }
    }
    cur += cp;
    curBytes += b;
    if (NEWLINE.test(cp)) {
      nl = cur.length;
      nlBytes = curBytes;
    }
    if (SPACE.test(cp)) {
      sp = cur.length;
      spBytes = curBytes;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** The `send-keys -l` calls that type `text` into `target`, one per chunk. */
export function literalTextCommands(target: string, text: string): string[][] {
  return chunkUtf8(text).map((piece) => ['send-keys', '-t', target, '-l', '--', piece]);
}

/** Stage `text` in a named buffer: the text goes on stdin (`load-buffer -`), not argv. */
export function loadBufferArgs(buffer: string): string[] {
  return ['load-buffer', '-b', buffer, '-'];
}
