// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ThemeSpec } from '../spec';
import { compileTheme } from '../compile';
import { TEXTURES } from '../spec';
import { cssPairs, failures } from './cssPairs';
import { checkRandom } from './checkRandom';
import { wcag } from './wcag';

/** 5,000 specs are in contrast.slow.test.ts. */
describe('readability rules', () => {
  it('the test maths agrees with known values', () => {
    expect(wcag([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 5);
    expect(wcag([0x76, 0x76, 0x76, 1], [255, 255, 255, 1])).toBeCloseTo(4.54, 2);
  });

  it('there are pairs from every stylesheet, and they can fail', () => {
    const pairs = cssPairs();
    expect(pairs.length).toBeGreaterThan(300);
    for (const f of ['global.css', 'review.css', 'herald.css', 'agents.css', 'mission.css', 'code.css']) {
      expect(pairs.some((p) => p.where.startsWith(f)), f).toBe(true);
    }
    const { vars } = compileTheme(JSON.parse(readFileSync('e2e/theme-shots/samples.json', 'utf8'))[0]);
    expect(failures(vars)).toEqual([]);
    expect(failures({ ...vars, '--text-primary': '#555555' }).length).toBeGreaterThan(5);
    expect(failures({ ...vars, '--on-accent': vars['--accent-fill'] }).length).toBeGreaterThan(0);
    expect(failures({ ...vars, '--texture-image': 'linear-gradient(rgba(255, 255, 255, 0.6), transparent)' }).length).toBeGreaterThan(0);
  });

  it('hold for the samples with every texture at full strength, at each Flair level', () => {
    const samples = JSON.parse(readFileSync('e2e/theme-shots/samples.json', 'utf8')) as ThemeSpec[];
    for (const s of samples) {
      for (const texture of TEXTURES) {
        const c = compileTheme({ ...s, texture, textureStrength: 3 });
        for (const flair of [{}, c.flair.subtle, c.flair.full]) expect(failures({ ...c.vars, ...flair }), `${s.id} ${texture}`).toEqual([]);
      }
    }
  }, 30_000);

  it('hold for 250 random specs', () => {
    expect(checkRandom(250, 11)).toEqual([]);
  }, 30_000);
});
