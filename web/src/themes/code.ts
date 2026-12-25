/**
 * A theme as a short text to send to somebody: "cmp1:" and the spec as
 * base64url JSON. It carries the full spec, never a seed: a later version may
 * draw another theme from the same seed.
 *
 * Reading is forgiving about what messengers do (spaces, line breaks, quotes,
 * text around it) and strict about the content: only validateSpec decides.
 */
import { keptId } from './kept';
import { validateSpec, type ThemeSpec } from './spec';

const PREFIX = 'cmp1:';
/** Far more than any code: a real one is about 700 characters. */
const MAX_INPUT = 20_000;

export function themeCode(spec: ThemeSpec): string {
  const { id: _id, ...rest } = validateSpec(spec) ?? spec;
  let bytes = '';
  for (const b of new TextEncoder().encode(JSON.stringify(rest))) bytes += String.fromCharCode(b);
  return PREFIX + btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The first whole {...} in the text: whatever was written after the code comes out as noise behind it. */
function firstObject(text: string): string | null {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(0, i + 1);
  }
  return null;
}

export type CodeResult = { spec: ThemeSpec } | { error: string };

export function readThemeCode(input: string): CodeResult {
  if (input.length > MAX_INPUT) return { error: 'That is too long for a theme code.' };
  // Spaces, line breaks and invisible characters, wherever a messenger put them.
  const text = input.replace(/[\s\p{Cc}\p{Cf}]/gu, '');
  const at = /cmp(\d+):/i.exec(text);
  if (!at) return { error: 'No theme code in there. A code starts with cmp1:' };
  if (at[1] !== '1') return { error: 'This code is from a newer version of Companion. Update the app to use it.' };
  const damaged = { error: 'This code is incomplete or damaged. Copy it again, from cmp1: to the end.' };
  const body = /^[\w+/-]*/.exec(text.slice(at.index + at[0].length))![0].replace(/-/g, '+').replace(/_/g, '/');
  try {
    // A single character left over holds no byte.
    const bytes = atob(body.length % 4 === 1 ? body.slice(0, -1) : body);
    const json = firstObject(new TextDecoder().decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0))));
    if (!json) return damaged;
    // Its own id: a code cannot pose as one of the built-in themes.
    const spec = validateSpec({ ...(JSON.parse(json) as object), id: 'x' });
    return spec ? { spec: { ...spec, id: keptId(spec) } } : { error: 'This code does not hold a valid theme.' };
  } catch {
    return damaged;
  }
}
