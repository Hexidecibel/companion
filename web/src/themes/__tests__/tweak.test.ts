import { describe, expect, it } from 'vitest';
import { hueDistance, parseHex, toLch } from '../color';
import { difference, isGoodTheme, themeFromSeed, TOO_ALIKE } from '../endless';
import { PRESETS } from '../presets';
import { MOTIONS, validateSpec, type ThemeSpec } from '../spec';
import { calmer, darker, mend, neighbours, threeOf, wilder } from '../tweak';
import { lcg, randomSpec } from './randomSpec';

const lch = (c: string) => toLch(parseHex(c));
const seeds = Array.from({ length: 300 }, (_, i) => themeFromSeed(i * 7919));
const all = [...PRESETS, ...seeds];
const strength = (s: ThemeSpec) => lch(s.colors.accent).c + lch(s.colors.accent2).c + lch(s.colors.spark).c;
const grey = (s: ThemeSpec) => strength(s) < 0.15;
const ok = (s: ThemeSpec) => { expect(validateSpec(s)).toEqual(s); expect(s.id).toMatch(/^c-/); };

describe('mend', () => {
  it('leaves good themes alone, repairs any other, and keeps the hues', () => {
    for (const s of seeds) expect(mend(s)).toBe(s);
    const rnd = lcg(11);
    for (let i = 0; i < 1500; i++) {
      const s = randomSpec(rnd, i);
      const t = mend(s);
      expect(isGoodTheme(t) || grey(t), JSON.stringify([s.colors, t.colors])).toBe(true);
      for (const k of ['accent', 'accent2'] as const) {
        const [a, b] = [lch(s.colors[k]), lch(t.colors[k])];
        if (a.c > 0.06 && b.c > 0.06) expect(hueDistance(a.h, b.h)).toBeLessThan(12);
      }
    }
  });

  it('black and white, and red with green, stay what was asked for', () => {
    const mono = { ...PRESETS[0], scene: undefined, colors: { bg: '#0a0a0a', surface: '#171717', text: '#f5f5f5', accent: '#ffffff', accent2: '#bdbdbd', spark: '#e0e0e0' } } as ThemeSpec;
    expect(mend(mono).colors).toEqual(mono.colors);
    const xmas = mend({ ...mono, colors: { ...mono.colors, bg: '#101a14', accent: '#ff4444', accent2: '#2fd36b', spark: '#ffd700' } });
    expect(isGoodTheme(xmas)).toBe(true);
    expect(hueDistance(lch(xmas.colors.accent).h, 25)).toBeLessThan(12);
    expect(hueDistance(lch(xmas.colors.accent2).h, 150)).toBeLessThan(12);
  });
});

describe('darker, calmer, wilder', () => {
  it('each does what it says, visibly, and comes to an end', () => {
    for (const s of all) {
      for (const [name, step, better] of [
        ['darker', darker, (a: ThemeSpec, b: ThemeSpec) => lch(b.colors.bg).l < lch(a.colors.bg).l],
        ['calmer', calmer, (a: ThemeSpec, b: ThemeSpec) => strength(b) < strength(a) + 0.001],
        // A hue near blue has less room for strength than one near pink: and red beside green is held back: hence 0.7.
        ['wilder', wilder, (a: ThemeSpec, b: ThemeSpec) => strength(b) > strength(a) * 0.7 && b.textureStrength >= a.textureStrength && MOTIONS.indexOf(b.motion) >= MOTIONS.indexOf(a.motion)],
      ] as const) {
        let at: ThemeSpec | null = s;
        let n = 0;
        while (at && n < 14) {
          const next: ThemeSpec | null = step(at);
          if (!next) break;
          ok(next);
          expect(next.name).toBe(s.name);
          expect(isGoodTheme(next) || grey(next), `${name} ${s.name} ${JSON.stringify(next.colors)}`).toBe(true);
          expect(better(at, next), `${name} ${s.name} step ${n}`).toBe(true);
          if (n === 0) expect(difference(at, next), `${name} ${s.name}`).toBeGreaterThan(0.02);
          at = next;
          n++;
        }
        expect(n, `${name} ${s.name} never ends`).toBeLessThan(14);
      }
    }
  });

  it('a light theme becomes its own night', () => {
    const day = PRESETS.find((p) => p.id === 'daylight')!;
    const night = darker(day)!;
    expect(night.mode).toBe('dark');
    expect(hueDistance(lch(night.colors.accent).h, lch(day.colors.accent).h)).toBeLessThan(8);
  });
});

describe('three to choose from', () => {
  const apart = (l: ThemeSpec[]) => { for (const [i, a] of l.entries()) for (const b of l.slice(i + 1)) expect(difference(a, b), `${a.name} / ${b.name}`).toBeGreaterThanOrEqual(TOO_ALIKE); };

  it('good, different ones pass as they are, with a description of ours', () => {
    const l = threeOf([PRESETS[0], PRESETS[7], PRESETS[9]]);
    expect(l.map((s) => s.name)).toEqual([PRESETS[0], PRESETS[7], PRESETS[9]].map((s) => s.name));
    for (const s of l) expect(s.description).toMatch(/^Described, \w+( and \w+)?$/);
  });

  it('three times the same, two, or one: filled up without another call', () => {
    for (const s of all.slice(0, 80)) {
      for (const answer of [[s, s, s], [s, { ...s, name: 'B' }], [s, 'junk', null]]) {
        const l = threeOf(answer);
        expect(l).toHaveLength(3);
        apart(l);
        l.forEach(ok);
        expect(new Set(l.map((x) => x.id)).size).toBe(3);
      }
    }
  });

  it('no theme in it: empty, whatever it is', () => {
    for (const x of [null, undefined, 'x', {}, [], [1, null, {}], { length: 3 }, [{ ...PRESETS[0], v: 2 }]]) expect(threeOf(x)).toEqual([]);
  });

  it('"More like this" goes on and on', () => {
    let n = 0;
    const seen: ThemeSpec[] = [];
    for (let i = 0; i < 12; i++) {
      const r = neighbours(PRESETS[2], n);
      expect(r.specs[0]).toBe(PRESETS[2]);
      apart(r.specs);
      expect(r.n).toBeGreaterThan(n);
      n = r.n;
      seen.push(...r.specs.slice(1));
    }
    expect(new Set(seen.map((s) => s.id)).size).toBe(24);
  });
});
