// @vitest-environment node
/**
 * Every colour, corner and font has to go through a variable, or a theme cannot
 * change it. New one needed? Add it to theme-tokens.css with its value there.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import postcss, { type Declaration } from 'postcss';
import { describe, expect, it } from 'vitest';

const SRC = resolve(process.cwd(), 'src');
const STYLES = join(SRC, 'styles');
/** The files that define the values. */
const TOKEN_FILES = ['variables.css', 'theme-tokens.css', 'flair-tokens.css'];
const COLOUR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|oklch|oklab|hwb|lab|lch)\(\s*[\d.]/i;

/** Allowed in stylesheets, with the reason. */
const CSS_ALLOWED: { reason: string; match: (file: string, d: Declaration) => boolean }[] = [
  { reason: 'a mask uses only the alpha of the colour', match: (_, d) => d.prop.endsWith('mask-image') },
  {
    reason: '@property initial values must be literal (the orb transitions between states)',
    match: (_, d) => d.parent?.type === 'atrule' && (d.parent as unknown as { name: string }).name === 'property',
  },
  { reason: 'a QR code is only readable on white', match: (_, d) => (d.parent as unknown as { selector: string }).selector === '.devices-qr img' },
];
/** Allowed in components, with the reason. */
const CODE_ALLOWED: Record<string, string> = {
  'context/ThemeContext.tsx': 'the swatches of the theme picker show the other themes',
  'themes/flairTokens.ts': 'the palettes of the classic six, and the source of flair-tokens.css',
  'utils/ansiParser.ts': 'the 256-colour cube and true colour are fixed by the program that prints them',
};

const sheets = readdirSync(STYLES).filter((f) => f.endsWith('.css'));
const decls = (file: string): Declaration[] => {
  const out: Declaration[] = [];
  postcss.parse(readFileSync(join(STYLES, file), 'utf8')).walkDecls((d) => { out.push(d); });
  return out;
};
const where = (file: string, d: Declaration) => `${file}:${d.source?.start?.line} ${d.prop}: ${d.value}`;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return /^(__tests__|__fixtures__|test)$/.test(name) ? [] : sources(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

describe('theme tokens', () => {
  const plain = sheets.filter((f) => !TOKEN_FILES.includes(f));

  it('no written-out colours in stylesheets', () => {
    const bad = plain.flatMap((f) =>
      decls(f).filter((d) => COLOUR.test(d.value) && !CSS_ALLOWED.some((a) => a.match(f, d))).map((d) => where(f, d)));
    expect(bad).toEqual([]);
  });

  it('no written-out corners or font lists in stylesheets', () => {
    const bad = plain.flatMap((f) =>
      decls(f)
        .filter((d) => (/^border(-\w+)*-radius$/.test(d.prop) && /\b[1-9]\d*px/.test(d.value))
          || (/^font(-family)?$/.test(d.prop) && /monospace|sans-serif|\bserif/.test(d.value)))
        .map((d) => where(f, d)));
    expect(bad).toEqual([]);
  });

  it('no written-out colours in components', () => {
    const bad = sources(SRC).flatMap((p) => {
      const file = relative(SRC, p);
      if (CODE_ALLOWED[file]) return [];
      return readFileSync(p, 'utf8').split('\n').flatMap((line, i) => {
        // Only strings can carry a colour; "#123" in a comment is an issue number.
        const strings = line.replace(/\/\/ .*$/, '').match(/'[^']*'|"[^"]*"|`[^`]*`/g) ?? [];
        return strings.some((s) => COLOUR.test(s)) ? [`${file}:${i + 1} ${line.trim()}`] : [];
      });
    });
    expect(bad).toEqual([]);
  });

  it('every token is defined once, and a colour and its -rgb twin agree', () => {
    const map = new Map<string, string>();
    for (const d of decls('theme-tokens.css')) {
      expect(map.has(d.prop), d.prop).toBe(false);
      map.set(d.prop, d.value);
    }
    // Herald's gradient end is one step off its solid card colour; both are kept exactly.
    const apart = new Set(['--herald-card-2']);
    for (const [name, value] of map) {
      const twin = map.get(`${name}-rgb`);
      if (!twin || !/^#[0-9a-f]{6}$/.test(value) || apart.has(name)) continue;
      expect(`${name} ${[1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)).join(', ')}`).toBe(`${name} ${twin}`);
    }
  });

  it('every variable used has a definition or a fallback', () => {
    // Only compiled themes have these; compile.test.ts checks that the compiler sets them.
    const compiled = ['--scheme', '--bubble-user-bar', '--bubble-agent-bar', '--figures', '--working', '--working-rgb', '--mark-waiting', '--mark-error', '--mark-running',
      '--edge-error', '--edge-running', '--fill-waiting', '--on-fill-waiting',
      '--status-strip', '--row-fill', '--row-fill-waiting', '--always-text', '--always-bg', '--always-line',
      '--scene-panel', '--scene-row', '--scene-head'];
    const defined = new Set(sheets.flatMap((f) => decls(f).filter((d) => d.prop.startsWith('--')).map((d) => d.prop)).concat(compiled));
    const bad = sheets.flatMap((f) =>
      decls(f).flatMap((d) => [...d.value.matchAll(/var\((--[\w-]+)\s*\)/g)].filter((m) => !defined.has(m[1])).map(() => where(f, d))));
    // Never defined since long before the tokens; giving them a value would change the screen.
    const known = /var\(--(bg-card|border|border-primary|text-tertiary)\)/;
    expect(bad.filter((b) => !known.test(b))).toEqual([]);
  });
});
