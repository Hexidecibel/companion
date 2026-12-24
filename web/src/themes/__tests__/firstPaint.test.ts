import { beforeEach, describe, expect, it } from 'vitest';
import html from '../../../index.html?raw';
import samples from '../../../e2e/theme-shots/samples.json';
import { CACHE_VERSION, applyTheme, cacheText, clearTheme, writeCache } from '../apply';
import { compileTheme, type FlairId } from '../compile';
import type { ThemeSpec } from '../spec';
import { lcg, randomSpec } from './randomSpec';

// The real script of the page, with the number Vite puts in.
const source = /<script>([\s\S]*?)<\/script>/.exec(html)![1].replace(/%THEME_CACHE_VERSION%/g, CACHE_VERSION);
const firstPaint = () => new Function(source)();
const root = document.documentElement;
const state = () => ({
  css: Object.fromEntries(Array.from({ length: root.style.length }, (_, i) => root.style.item(i)).sort().map((n) => [n, root.style.getPropertyValue(n)])),
  className: root.className,
  motion: root.dataset.themeMotion,
});
const reset = () => {
  root.removeAttribute('style');
  root.className = '';
  delete root.dataset.themeMotion;
};
const spec = samples[2] as ThemeSpec;

function save(s: ThemeSpec, flair: FlairId = 'full', change?: (c: any) => void) {
  const text = JSON.stringify(s);
  localStorage.setItem('companion_theme', s.id);
  localStorage.setItem('companion_theme_spec', text);
  localStorage.setItem('companion_flair', flair);
  const cache = JSON.parse(cacheText(compileTheme(s), text));
  change?.(cache);
  localStorage.setItem('companion_theme_cache', JSON.stringify(cache));
}

describe('first paint', () => {
  beforeEach(() => {
    localStorage.clear();
    reset();
  });
  const expectMidnight = () => expect(state()).toEqual({ css: {}, className: '', motion: undefined });

  it.each<FlairId>(['off', 'subtle', 'full'])('paints the same as the app does (Flair %s), for any spec', (flair) => {
    const rnd = lcg(21);
    for (const s of [...(samples as ThemeSpec[]), ...Array.from({ length: 15 }, (_, i) => randomSpec(rnd, i))]) {
      reset();
      save(s, flair);
      firstPaint();
      const painted = state();
      expect(painted.className, JSON.stringify(s)).toBe('theme-custom');
      reset();
      applyTheme(compileTheme(s), flair);
      expect(painted).toEqual(state());
    }
  });

  it('leaves the classic six as they were', () => {
    save(spec);
    for (const id of ['ocean', 'forest', 'warm', 'rose', 'graphite', 'midnight']) {
      reset();
      localStorage.setItem('companion_theme', id);
      firstPaint();
      expect(state()).toEqual({ css: {}, className: id === 'midnight' ? '' : `theme-${id}`, motion: undefined });
    }
  });

  it('no theme, no cache or an unknown id is Midnight', () => {
    firstPaint();
    expectMidnight();
    localStorage.setItem('companion_theme', 'c-1');
    firstPaint();
    expectMidnight();
  });

  it('text that is not a whole cache is Midnight', () => {
    save(spec);
    const whole = localStorage.getItem('companion_theme_cache')!;
    for (const bad of ['', '{', 'null', '[]', '7', '"x"', '{}', whole.slice(0, whole.length / 2), `${whole}x`, whole.replace(/"vars"/g, '"wars"'), ' '.repeat(300_000) + whole]) {
      localStorage.setItem('companion_theme_cache', bad);
      firstPaint();
      expectMidnight();
    }
  });

  const TAMPERED: [string, (c: any) => void][] = [
    ['another app version', (c) => { c.v = 'old'; }],
    ['no version', (c) => { delete c.v; }],
    ['another theme', (c) => { c.id = 'c-other'; }],
    ['another spec with the same id', (c) => { c.spec = c.spec.replace('round', 'sharp'); }],
    ['a lost variable', (c) => { delete c.vars['--bg-primary']; }],
    ['a lost Flair level', (c) => { delete c.flair.full; }],
    ['an extra variable', (c) => { c.vars['--more'] = '1px'; }],
    ['an unknown motion', (c) => { c.motion = 'x" onload="'; }],
    ['a value that is no text', (c) => { c.vars['--bg-primary'] = 5; }],
    ['an empty value', (c) => { c.vars['--bg-primary'] = ''; }],
    ...['url(https://evil.invalid/x.png)', 'url("https://evil.invalid/x.png")', 'url("data:text/html,x")', 'url("data:image/svg+xml,a") , url("//evil.invalid")', 'image-set("x" 1x)', 'red; } body { display: none', 'var(--x)', 'expression(alert(1))',
      '/* x', '\\75rl(x)', '"x"', '@import x', 'red !important', 'attr(x)', '<b>', 'env(x)', 'calc(1px + 1px)', 'red\n}']
      .map((v): [string, (c: any) => void] => [`the value ${JSON.stringify(v)}`, (c) => { c.vars['--bg-primary'] = v; }]),
    ...['color', 'background-image', '--X', '--a b', '--', '__proto__', '--app-height', '--safe-area-top', '--font-scale', '--fs-md', '--x;y']
      .map((n): [string, (c: any) => void] => [`the name ${n}`, (c) => {
        const { '--bg-primary': v, ...rest } = c.vars;
        c.vars = JSON.parse(JSON.stringify(rest).replace('{', `{${JSON.stringify(n)}:${JSON.stringify(v)},`));
      }]),
    ['bad Flair values', (c) => { c.flair.full['--flair-bg-glow'] = 'url(x)'; }],
  ];
  it.each(TAMPERED)('all or nothing: %s is Midnight', (_, change) => {
    save(spec, 'full', change);
    firstPaint();
    expectMidnight();
  });

  it('blocked storage is Midnight, without an error', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
    try { expect(firstPaint).not.toThrow(); } finally { Object.defineProperty(globalThis, 'localStorage', real); }
    expectMidnight();
  });
});

describe('applyTheme and the cache', () => {
  beforeEach(() => {
    localStorage.clear();
    reset();
  });

  it('switching and clearing leave nothing behind, and keep what other code set', () => {
    root.style.setProperty('--font-scale', '1.15');
    root.style.setProperty('--app-height', '700px');
    root.style.height = '1px';
    const before = state();
    applyTheme(compileTheme(spec), 'full');
    applyTheme(compileTheme(samples[1] as ThemeSpec), 'off');
    expect(Object.keys(state().css).some((n) => n.startsWith('--flair-'))).toBe(false);
    clearTheme();
    expect(state()).toEqual(before);
  });

  it('caches only the saved theme, not a preview', () => {
    writeCache(compileTheme(spec), spec);
    expect(localStorage.getItem('companion_theme_cache')).toBeNull();
    localStorage.setItem('companion_theme_spec', JSON.stringify(spec));
    writeCache(compileTheme(spec), spec);
    expect(JSON.parse(localStorage.getItem('companion_theme_cache')!).id).toBe(spec.id);
  });
});
