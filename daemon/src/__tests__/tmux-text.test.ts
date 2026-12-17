import { chunkUtf8, TMUX_TEXT_CHUNK_BYTES } from '../tmux-text';

const bytes = (s: string) => Buffer.byteLength(s, 'utf8');

/** Every piece fits, none is empty, no lone surrogate, and they join back. */
function check(text: string, max: number): string[] {
  const parts = chunkUtf8(text, max);
  expect(parts.join('')).toBe(text);
  for (const p of parts) {
    expect(bytes(p)).toBeLessThanOrEqual(max);
    if (text) expect(p.length).toBeGreaterThan(0);
    // A split surrogate pair would not survive a UTF-8 round trip.
    expect(Buffer.from(p, 'utf8').toString('utf8')).toBe(p);
  }
  return parts;
}

describe('chunkUtf8', () => {
  it('keeps short and empty text as one piece', () => {
    expect(chunkUtf8('')).toEqual(['']);
    expect(chunkUtf8('hello')).toEqual(['hello']);
  });

  it('defaults to 4 KB pieces', () => {
    expect(TMUX_TEXT_CHUNK_BYTES).toBe(4096);
    const parts = check('a'.repeat(10000), TMUX_TEXT_CHUNK_BYTES);
    expect(parts.map(bytes)).toEqual([4096, 4096, 1808]);
  });

  it('text exactly at the limit is one piece; one byte over is two', () => {
    expect(chunkUtf8('a'.repeat(16), 16)).toHaveLength(1);
    expect(check('a'.repeat(17), 16)).toEqual(['a'.repeat(16), 'a']);
  });

  it('never splits a multi-byte character at the boundary', () => {
    // 15 ASCII + a 2-byte char: 17 bytes, the char must move whole.
    expect(check('a'.repeat(15) + 'é', 16)).toEqual(['a'.repeat(15), 'é']);
    // 3-byte CJK chars: 5 fit in 16 bytes.
    const cjk = '漢'.repeat(12);
    const parts = check(cjk, 16);
    expect(parts.map(bytes)).toEqual([15, 15, 6]);
  });

  it('never splits an emoji surrogate pair', () => {
    const text = 'a'.repeat(14) + '😀' + 'b'; // 14 + 4 + 1 bytes
    expect(check(text, 16)).toEqual(['a'.repeat(14), '😀b']);
    // Only emoji, odd limit: each piece holds whole emoji.
    const parts = check('😀'.repeat(10), 10);
    expect(parts.every((p) => p === '😀😀')).toBe(true);
    // ZWJ sequences and flags survive the round trip.
    check('👩‍👩‍👧‍👦🇨🇦'.repeat(50) + ' x', 23);
  });

  it('prefers to cut after a line break, then after whitespace', () => {
    expect(check('aaaaaaaaaa\nbbbbbbbbbb', 16)).toEqual(['aaaaaaaaaa\n', 'bbbbbbbbbb']);
    expect(check('aaaaaaaaaa bbbbbbbbbb', 16)).toEqual(['aaaaaaaaaa ', 'bbbbbbbbbb']);
    // A line break in the first half loses to a later space.
    expect(check('aa\naaaaaaaaa bbbbbbbbbb', 16)).toEqual(['aa\naaaaaaaaa ', 'bbbbbbbbbb']);
  });

  it('a leading break followed by a multi-byte char still fits', () => {
    check(' ' + 'a'.repeat(15) + '😀', 16);
    check(' ' + 'a'.repeat(14) + '😀😀 c', 16);
  });

  it('handles large mixed text', () => {
    let s = '';
    for (let i = 0; s.length < 60000; i++) s += `line ${i} héllo 漢字 😀 ${'x'.repeat(i % 97)}\n`;
    check(s, TMUX_TEXT_CHUNK_BYTES);
    check(s, 37);
  });
});
