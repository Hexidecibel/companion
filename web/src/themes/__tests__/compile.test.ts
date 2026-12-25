// @vitest-environment node
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { compileTheme } from '../compile';
import { TEXTURES, type ThemeSpec } from '../spec';
import { definedIn, readStyle, styleFiles } from './cssPairs';
import { lcg, randomSpec } from './randomSpec';
import { okHue, parseColor } from './wcag';

const samples = JSON.parse(readFileSync('e2e/theme-shots/samples.json', 'utf8')) as ThemeSpec[];
const byId = (id: string) => samples.find((s) => s.id === id)!;
const many = (n: number, seed = 1) => {
  const rnd = lcg(seed);
  return Array.from({ length: n }, (_, i) => randomSpec(rnd, i));
};
const all = (s: ThemeSpec) => {
  const c = compileTheme(s);
  return { ...c.vars, ...c.flair.full };
};

/** Variables in the token files the compiler leaves alone. */
const NOT_THEME: [RegExp, string][] = [
  [/^--font-scale$/, 'the text size setting, set on <html> by itself'],
  [/^--fs-/, 'sizes, computed from --font-scale'],
];

describe('compileTheme', () => {
  it.each(['dark', 'light'] as const)('sets every variable of the three token files (%s)', (mode) => {
    const c = compileTheme({ ...samples[0], mode });
    const skip = (n: string) => NOT_THEME.some(([re]) => re.test(n));
    const missing = (file: string, have: object) => [...definedIn(file)].filter((n) => !(n in have) && !skip(n));
    expect(missing('variables.css', c.vars)).toEqual([]);
    expect(missing('theme-tokens.css', c.vars)).toEqual([]);
    expect(missing('flair-tokens.css', c.flair.subtle)).toEqual([]);
    expect(missing('flair-tokens.css', c.flair.full)).toEqual([]);
    // The list of exceptions may not go stale, nor may the compiler set one of them.
    for (const [re] of NOT_THEME) {
      expect([...definedIn('variables.css'), ...definedIn('theme-tokens.css')].some((n) => re.test(n)), String(re)).toBe(true);
      expect(Object.keys(c.vars).filter((n) => re.test(n))).toEqual([]);
    }
  });

  it('sets nothing the stylesheets do not know, and everything theme-custom.css asks for', () => {
    const css = styleFiles.map(readStyle).join('\n');
    const known = new Set([...css.matchAll(/--[\w-]+/g)].map((m) => m[0]));
    const vars = all(samples[0]);
    expect(Object.keys(vars).filter((n) => !known.has(n))).toEqual([]);
    const used = [...readStyle('theme-custom.css').matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]);
    // --safe-top is the device's, not the theme's.
    const scene = all({ ...samples[0], mode: 'dark', scene: 'holo' });
    expect(used.filter((n) => !(n in vars) && !(n.startsWith('--scene-') && n in scene) && n !== '--safe-top')).toEqual([]);
    // What only a scene has is asked for only where there is one.
    for (const m of readStyle('theme-custom.css').matchAll(/([^{}]+)\{[^{}]*var\(--scene-/g)) expect(m[1]).toContain('[data-theme-scene]');
  });

  it('values stand on their own: no reference, no address, nothing undefined', () => {
    for (const s of [...samples, ...many(300)]) {
      for (const [name, value] of Object.entries(all(s))) {
        const plain = value.replace(/url\("data:image\/svg\+xml,[^"]*"\)/, '');
        if (/var\(|url\(|https?:|[;{}<>\\]|NaN|undefined|null|Infinity/.test(plain) || !value) throw new Error(`${name}: ${value}`);
      }
    }
  });

  it('is pure: same spec, same theme; the input is not changed', () => {
    const s = Object.freeze({ ...byId('s-neon'), colors: Object.freeze({ ...byId('s-neon').colors }) }) as ThemeSpec;
    expect(compileTheme(s)).toEqual(compileTheme(JSON.parse(JSON.stringify(s))));
  });

  it('name and description change nothing', () => {
    const s = samples[1];
    expect(compileTheme({ ...s, name: 'other', description: '};' })).toEqual(compileTheme(s));
  });

  it('is cheap enough for a page of preview cards', () => {
    const specs = many(200, 9);
    specs.slice(0, 50).forEach(compileTheme);
    const t = performance.now();
    specs.forEach(compileTheme);
    // About 1 ms each; 8 leaves room for a busy machine.
    expect((performance.now() - t) / specs.length).toBeLessThan(8);
  });

  it('keeps the status colours in their hue ranges, whatever the theme', () => {
    const ranges: Record<string, [number, number]> = { waiting: [60, 95], error: [10, 35], running: [135, 165] };
    const NAMES: [string, keyof typeof ranges][] = [
      ['--status-waiting', 'waiting'], ['--dot-waiting', 'waiting'], ['--accent-amber', 'waiting'],
      ['--status-error', 'error'], ['--dot-error', 'error'], ['--accent-red', 'error'],
      ['--status-running', 'running'], ['--dot-done', 'running'], ['--accent-green', 'running'],
    ];
    for (const s of [...samples, ...many(400, 4)]) {
      const { vars } = compileTheme(s);
      for (const [name, status] of NAMES) {
        const c = okHue(parseColor(vars[name])!);
        // Near white or black there is no hue left to judge.
        if (c.c < 0.04) continue;
        const [lo, hi] = ranges[status];
        if (c.h < lo - 1 || c.h > hi + 1) throw new Error(`${name} ${vars[name]} has hue ${c.h.toFixed(0)} (${JSON.stringify(s)})`);
      }
    }
  });

  it('an accent close to a status colour adds a shape to that status', () => {
    // Red, amber, green; and blue, close to none.
    for (const [accent, status] of [['#e02b3c', 'error'], ['#e0a03a', 'waiting'], ['#3ddc7a', 'running'], ['#2563eb', null]] as const) {
      const c = compileTheme({ ...samples[4], colors: { ...samples[4].colors, accent, accent2: accent } });
      expect(c.near).toEqual(status ? [status] : []);
      for (const s of ['waiting', 'error', 'running']) expect(c.vars[`--mark-${s}`] === 'none', `${accent} ${s}`).toBe(s !== status);
      expect(c.vars['--edge-error'].startsWith('6px')).toBe(status === 'error');
      expect(c.vars['--edge-running'].startsWith('6px')).toBe(status === 'running');
    }
  });

  it('uses the given terminal colours as far as they can be read', () => {
    const terminal = Array.from({ length: 16 }, (_, i) => (i % 8 === 1 ? '#ff8888' : '#dddddd'));
    const { vars } = compileTheme({ ...samples[0], terminal });
    expect(vars['--ansi-1']).toBe('#ff8888');
    expect(vars['--ansi-7']).toBe('#dddddd');
  });

  it('the seed changes a texture made from it, and only that', () => {
    const s = byId('s-contour');
    const [a, b] = [1, 2].map((seed) => compileTheme({ ...s, seed }));
    const differs = Object.keys(a.vars).filter((n) => a.vars[n] !== b.vars[n]);
    expect(differs).toContain('--texture-image');
    expect(differs.filter((n) => !n.startsWith('--texture'))).toEqual([]);
  });

  it('still means no motion; motion never speeds up beyond calm', () => {
    const [still, moving] = (['still', 'drift'] as const).map((motion) => all({ ...samples[4], motion }));
    const times = (v: Record<string, string>) => Object.entries(v).filter(([, x]) => /^[\d.]+s$/.test(x));
    expect(times(still).length).toBeGreaterThan(0);
    for (const [n, x] of times(still)) expect(parseFloat(x), n).toBe(0);
    for (const [n, x] of times(moving)) expect(parseFloat(x), n).toBeGreaterThanOrEqual(3);
  });
});

describe('scenes', () => {
  const specs = many(300, 12).filter((s) => s.scene);
  it('only dark themes have one, coloured by the theme', () => {
    expect(specs.length).toBeGreaterThan(50);
    for (const s of specs) {
      const { scene, vars } = compileTheme(s);
      expect(!!scene).toBe(s.mode === 'dark');
      expect('--scene-cap' in vars).toBe(s.mode === 'dark');
      if (scene) expect(scene).toMatchObject({ id: s.scene, seed: s.seed ?? 1, colors: { accent: s.colors.accent, accent2: s.colors.accent2, spark: s.colors.spark } });
    }
  });
  it('chat, code and rows stand on sheets at least 90% solid', () => {
    for (const s of specs.filter((x) => x.mode === 'dark')) {
      const { vars } = compileTheme(s);
      for (const n of ['panel', 'page', 'row']) expect(parseColor(vars[`--scene-${n}`])![3]).toBeGreaterThanOrEqual(0.9);
      expect(parseColor(vars['--scene-head'])![3]).toBeGreaterThanOrEqual(0.5);
    }
  });
  it('approval, question, plan, trust and auto-mode cards let nothing through', () => {
    const css = readStyle('theme-custom.css');
    const opaque = css.slice(css.indexOf('/* Whatever asks for a decision'), css.indexOf('/* Amber in a light theme'));
    expect(opaque).not.toContain('--scene-');
    // Nor does a later rule for scenes touch them.
    expect(css.slice(css.indexOf('   Scenes:'))).not.toMatch(/question-block|approval|plan-card|trust|waiting-banner|prompt-guard|herald-action|worker-card/);
  });
});

describe('textures', () => {
  it('are only our own gradients or a small tile', () => {
    for (const texture of TEXTURES) {
      for (const seed of [0, 1, 0xffffffff]) {
        const { vars } = compileTheme({ ...samples[2], texture, textureStrength: 3, seed });
        const image = vars['--texture-image'];
        if (texture === 'none') { expect(image).toBe('none'); continue; }
        expect(image).toMatch(/^(url\("data:image\/svg\+xml,|(repeating-)?(linear|radial)-gradient\()/);
        expect(image.length, texture).toBeLessThan(24_000);
        if (image.startsWith('url')) {
          const svg = decodeURIComponent(image.slice(24, -2));
          expect(svg).toMatch(/^<svg .*<\/svg>$/);
          expect(svg.replace("xmlns='http://www.w3.org/2000/svg'", '')).not.toMatch(/script|href|on\w+=|http|foreignObject|style/i);
        }
      }
      expect(compileTheme({ ...samples[2], texture, textureStrength: 0 }).vars['--texture-image']).toBe('none');
    }
  });
});

describe('theme-custom.css', () => {
  const rules: { selector: string; background?: string; image: boolean; animated: boolean }[] = [];
  postcss.parse(readStyle('theme-custom.css')).walkRules((r) => {
    if ((r.parent as { name?: string }).name === 'keyframes') return;
    const get = (p: string) => (r.nodes.find((n) => n.type === 'decl' && n.prop === p) as { value: string } | undefined)?.value;
    for (const selector of r.selectors) {
      rules.push({ selector, background: get('background'), image: !!get('background-image'), animated: !!(get('animation') ?? get('animation-name')) });
    }
  });

  it('touches compiled themes only', () => {
    expect(rules.map((r) => r.selector).filter((s) => !s.includes('.theme-custom'))).toEqual([]);
  });

  it('cards that ask for a decision end in a solid colour in every theme, without motion', () => {
    const cards = ['.msg-approval-prompt', '.question-block:not(.trust-card)', '.plan-card', '.waiting-banner-amber', '.prompt-guard-new', '.worker-card-question', '.herald-action', '.herald-action--hard'];
    // Solid in the normal stylesheet already: question, trust, countdown and "Blocked by auto mode" cards.
    const solidAnyway: [string, string][] = [['.live-auq-card', '--bg-secondary'], ['.trust-card', '--panel-card'], ['.blocked-row', '--bg-secondary']];
    const global = readStyle('global.css');
    for (const [sel, name] of solidAnyway) expect(global).toMatch(new RegExp(`\\n\\${sel} \\{[^}]*background: var\\(${name}\\);`));
    for (const s of samples) {
      const vars = all(s);
      const solid = (css: string) => {
        const last = css.replace(/var\((--[\w-]+)\)/g, (_, n) => vars[n]).trim();
        // Either the last layer is a plain colour, or a gradient without any transparent stop.
        return /(^|, )#[0-9a-f]{6}$/.test(last) || (/^linear-gradient/.test(last) && !/rgba|transparent/.test(last));
      };
      for (const sel of cards) {
        const rule = rules.find((r) => r.selector === `.theme-custom ${sel}` && r.background);
        expect(rule && solid(rule.background!), `${sel} in ${s.id}`).toBe(true);
        expect(rule!.animated).toBe(false);
      }
      for (const [, name] of solidAnyway) expect(vars[name]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('uses nothing that is slow to paint, and animates opacity only', () => {
    const css = readStyle('theme-custom.css');
    expect(css).not.toMatch(/backdrop-filter|filter:(?! none)|background-attachment/);
    postcss.parse(css).walkAtRules('keyframes', (k) => k.walkDecls((d) => { expect(d.prop).toBe('opacity'); }));
    expect(css).toMatch(/prefers-reduced-motion/);
    expect(css).toMatch(/forced-colors/);
  });
});
