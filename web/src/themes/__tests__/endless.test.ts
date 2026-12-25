// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseHex, toLch } from '../color';
import { compileTheme } from '../compile';
import { difference, ENDLESS_SCENES, EndlessFeed, endlessTheme, familiesFor, FILTERS, isGoodTheme, IDEA_BACK, LOOK_BACK, OPPOSITES, sameIdea, themeFromSeed, themeLike, TOO_ALIKE, type Filter } from '../endless';
import { FAMILIES } from '../families';
import { PRESETS } from '../presets';
import { MAX_DESCRIPTION, MAX_NAME, validateSpec } from '../spec';
import { failures } from './cssPairs';

const seeds = (n: number, from = 1) => Array.from({ length: n }, (_, i) => (from + Math.imul(i, 0x9e3779b1)) >>> 0);

/** The heaviest checks take about 2 s here and can pass 5 s on a busy CI machine. */
const SLOW_MACHINE_MS = 30_000;

describe('themeFromSeed', () => {
  it('same seed, same theme; another seed, another theme', () => {
    expect(themeFromSeed(12345)).toEqual(themeFromSeed(12345));
    expect(new Set(seeds(500).map((s) => JSON.stringify(themeFromSeed(s).colors))).size).toBe(500);
  });

  it('does not depend on what was made before, or on Math.random and the clock', () => {
    const first = seeds(20, 77).map(themeFromSeed);
    const back = seeds(20, 77).reverse().map(themeFromSeed).reverse();
    expect(back).toEqual(first);
  });

  it('gives valid specs that survive saving unchanged, with names that fit', () => {
    for (const s of seeds(1000, 5)) {
      const spec = themeFromSeed(s);
      expect(validateSpec(JSON.parse(JSON.stringify(spec)))).toEqual(spec);
    }
    for (const f of FAMILIES) {
      for (const a of f.words[0]) for (const b of f.words[1]) expect(`${a} ${b}`.length).toBeLessThanOrEqual(MAX_NAME);
      expect(`${f.label}, yellow and orange`.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
    }
  });

  it('uses every family, none for more than a sixth', () => {
    const count = new Map<string, number>();
    for (const s of seeds(3000, 9)) count.set(endlessTheme(s).family, (count.get(endlessTheme(s).family) ?? 0) + 1);
    expect(count.size).toBe(FAMILIES.length);
    expect(Math.max(...count.values())).toBeLessThan(500);
    expect(Math.min(...count.values())).toBeGreaterThan(80);
  });

  it('about one in eight has a scene, every scene its turn, never a light theme', () => {
    const all = seeds(6000, 21).map(themeFromSeed);
    const moving = all.filter((s) => s.scene);
    expect(moving.length / all.length).toBeGreaterThan(0.105);
    expect(moving.length / all.length).toBeLessThan(0.145);
    expect(moving.every((s) => s.mode === 'dark')).toBe(true);
    for (const id of ENDLESS_SCENES) expect(moving.filter((s) => s.scene === id).length, id).toBeGreaterThan(moving.length / 16);
  });

  it('300 seeds keep every readability rule', () => {
    for (const s of seeds(300, 31)) {
      const spec = themeFromSeed(s);
      const c = compileTheme(spec);
      expect(failures({ ...c.vars, ...c.flair.full }), JSON.stringify(spec)).toEqual([]);
    }
  }, 30_000);
});

describe('isGoodTheme', () => {
  const base = PRESETS.find((p) => p.id === 'synthwave')!;
  const withColors = (c: Partial<typeof base.colors>) => ({ ...base, colors: { ...base.colors, ...c } });
  it('likes the hand-made themes', () => {
    expect(PRESETS.filter((p) => !isGoodTheme(p)).map((p) => p.id)).toEqual([]);
  }, SLOW_MACHINE_MS);
  it('refuses mud, a clash, dullness and an accent that sinks into the page', () => {
    expect(isGoodTheme(withColors({ accent: '#7a6a45' }))).toBe(false);
    expect(isGoodTheme(withColors({ accent: '#ff3b30', accent2: '#1fc85a' }))).toBe(false);
    expect(isGoodTheme(withColors({ accent: '#a8a8a8', accent2: '#909090', spark: '#c0c0c0' }))).toBe(false);
    expect(isGoodTheme(withColors({ accent: '#3a1a6b' }))).toBe(false);
  });
});

describe('EndlessFeed', () => {
  it('is the same row for the same start, whichever card is asked for first', () => {
    const a = new EndlessFeed(4);
    const b = new EndlessFeed(4);
    b.get(30);
    expect(Array.from({ length: 31 }, (_, i) => a.get(i))).toEqual(Array.from({ length: 31 }, (_, i) => b.get(i)));
  });

  it('no two of the last 12 look alike, over 1,000 cards', () => {
    const feed = new EndlessFeed(99);
    for (let i = 1; i < 1000; i++) {
      for (let j = Math.max(0, i - LOOK_BACK); j < i; j++) {
        const gap = difference(feed.get(i).spec, feed.get(j).spec);
        if (gap < TOO_ALIKE) throw new Error(`cards ${j} and ${i} differ by ${gap.toFixed(3)}`);
      }
    }
  });

  it('neighbours differ at a glance: no idea twice within seven cards, no name twice within sixty', () => {
    const feed = new EndlessFeed(2024);
    const row = Array.from({ length: 1000 }, (_, i) => feed.get(i).spec);
    const again = row.filter((s, i) => row.slice(Math.max(0, i - IDEA_BACK), i).some((r) => sameIdea(r, s)));
    const names = row.filter((s, i) => row.slice(Math.max(0, i - 60), i).some((r) => r.name === s.name));
    // The rare exception is a card for which 120 draws found nothing better.
    expect(again.length).toBeLessThanOrEqual(10);
    expect(names.length).toBeLessThanOrEqual(10);
    // No colour of page takes over: of the dark ones with a hue, no sixth of the circle has more than a third.
    const pages = row.filter((s) => s.mode === 'dark').map((s) => toLch(parseHex(s.colors.bg))).filter((c) => c.c > 0.022);
    for (let from = 0; from < 360; from += 60) expect(pages.filter((c) => c.h >= from && c.h < from + 60).length / pages.length, `${from}`).toBeLessThan(0.34);
  });

  it('a scene only gets colours that suit it, and earthy themes none', () => {
    const themes = seeds(4000, 88).map(endlessTheme);
    for (const { spec, family } of themes.filter((t) => t.spec.scene)) {
      const [a, b] = [spec.colors.accent, spec.colors.accent2].map((c) => toLch(parseHex(c)));
      expect(family).not.toBe('earthy');
      for (const c of [a, b]) if (c.c > 0.05) expect(c.h > 95 && c.h < 135, `${spec.scene} ${JSON.stringify(spec.colors)}`).toBe(false);
    }
  });

  const sets: Filter[][] = [];
  for (let bits = 0; bits < 1 << FILTERS.length; bits++) {
    const set = FILTERS.filter((_, i) => bits & (1 << i));
    if (set.every((f) => !OPPOSITES[f].some((o) => set.includes(o)))) sets.push(set);
  }
  it('every combination of filters that can be chosen gives as many themes as wanted, all matching', () => {
    expect(sets.length).toBeGreaterThan(20);
    for (const set of sets) {
      expect(familiesFor(set).length, set.join()).toBeGreaterThan(0);
      const feed = new EndlessFeed(7, set);
      const got = Array.from({ length: 30 }, (_, i) => feed.get(i));
      for (const g of got) for (const f of set) expect(g?.tags, set.join()).toContain(f);
      expect(new Set(got.map((g) => g.seed)).size, set.join()).toBe(30);
    }
  }, SLOW_MACHINE_MS);
  it('"Moving" shows only scenes, and not the same one twice in a row', () => {
    const feed = new EndlessFeed(5, ['moving']);
    const row = Array.from({ length: 60 }, (_, i) => feed.get(i).spec.scene);
    expect(row.every(Boolean)).toBe(true);
    expect(row.filter((s, i) => s === row[i - 1])).toEqual([]);
  });
  it('opposites are mutual', () => {
    for (const a of FILTERS) for (const b of OPPOSITES[a]) expect(OPPOSITES[b], `${a} ${b}`).toContain(a);
  });

  it('is fast enough to make a row while scrolling', () => {
    const feed = new EndlessFeed(3);
    feed.get(50);
    const t = performance.now();
    feed.get(350);
    expect((performance.now() - t) / 300).toBeLessThan(4);
  });
});

describe('themeLike', () => {
  it('stays in the mood, differs from its base and from its brothers, and is valid and good', () => {
    for (const base of [...PRESETS, ...seeds(40, 3).map(themeFromSeed)]) {
      const row = Array.from({ length: 8 }, (_, i) => themeLike(base, i));
      expect(themeLike(base, 2)).toEqual(row[2]);
      expect(new Set(row.map((r) => JSON.stringify(r.colors))).size).toBe(8);
      for (const r of row) {
        expect(validateSpec(JSON.parse(JSON.stringify(r)))).toEqual(r);
        expect(isGoodTheme(r)).toBe(true);
        expect(r.mode).toBe(base.mode);
        expect(difference(base, r)).toBeGreaterThan(0.1);
      }
    }
  });

  it('every name is made of real words, also for neighbours of the hand-made themes', () => {
    const words = new Set(FAMILIES.flatMap((f) => [...f.words[0], ...f.words[1]]));
    const names = [
      ...Array.from({ length: 1500 }, (_, i) => themeFromSeed(i * 7919).name),
      ...PRESETS.flatMap((p) => Array.from({ length: 40 }, (_, n) => themeLike(p, n).name)),
    ];
    expect(names.filter((n) => n.split(' ').length !== 2 || !n.split(' ').every((w) => words.has(w)))).toEqual([]);
  });
});
