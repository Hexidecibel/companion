// @vitest-environment node
import { existsSync, readFileSync, statSync } from 'node:fs';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { BUNDLED, FONT_SETS } from '../fonts';
import { readStyle, styleFiles } from './cssPairs';

const faces: { family: string; file: string; display: string; range: string }[] = [];
postcss.parse(readStyle('theme-fonts.css')).walkAtRules('font-face', (r) => {
  const get = (p: string) => (r.nodes!.find((n) => n.type === 'decl' && n.prop === p) as unknown as { value: string }).value;
  faces.push({ family: get('font-family').slice(1, -1), file: /^url\('([^']+)'\) format\('woff2'\)$/.exec(get('src'))![1], display: get('font-display'), range: get('unicode-range') });
});
const size = (f: string) => statSync(`node_modules/${f}`).size;

describe('bundled fonts', () => {
  it('at most 80 KB per theme and 400 KB in total', () => {
    expect(faces.reduce((n, f) => n + size(f.file), 0)).toBeLessThanOrEqual(400 * 1024);
    for (const [id, set] of Object.entries(FONT_SETS)) {
      const text = Object.values(set).join();
      const used = faces.filter((f) => text.includes(f.family));
      expect(used.length, id).toBe(id === 'system' ? 0 : 2);
      expect(used.reduce((n, f) => n + size(f.file), 0), id).toBeLessThanOrEqual(80 * 1024);
    }
  });

  it('come from pinned @fontsource packages under the OFL, and docs/themes.md names them', () => {
    const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
    const docs = readFileSync('../docs/themes.md', 'utf8');
    for (const name of new Set(faces.map((f) => f.file.split('/').slice(0, 2).join('/')))) {
      expect(name).toMatch(/^@fontsource\//);
      expect(dependencies[name]).toMatch(/^\d+\.\d+\.\d+$/);
      expect(existsSync(`node_modules/${name}/LICENSE`)).toBe(true);
      expect(readFileSync(`node_modules/${name}/LICENSE`, 'utf8')).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/i);
      expect(docs).toContain(name);
    }
  });

  it('swap in, and leave other scripts to the system fonts behind them', () => {
    for (const f of faces) {
      expect(f.display).toBe('swap');
      expect(f.range).toMatch(/^U\+0000-00FF/);
      expect(f.range).not.toMatch(/U\+0?[3-9A-E][0-9A-F]{2}\b/);
      expect(BUNDLED).toContain(f.family);
    }
    for (const set of Object.values(FONT_SETS)) for (const stack of Object.values(set) as string[]) {
      expect(stack).toMatch(/(sans-serif|serif|monospace)$/);
      expect(stack.split(',').filter((x) => !BUNDLED.includes(x.trim().slice(1, -1))).length).toBeGreaterThan(2);
    }
  });

  it('have names no classic stack uses, so the classic themes never fetch one', () => {
    for (const file of styleFiles.filter((f) => f !== 'theme-fonts.css')) {
      for (const name of BUNDLED) expect(readStyle(file).includes(name), `${name} in ${file}`).toBe(false);
    }
  });
});
