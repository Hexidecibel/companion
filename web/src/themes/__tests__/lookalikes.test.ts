// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileTheme } from '../compile';
import { PRESETS } from '../presets';
import { readFileSync } from 'node:fs';
import { distance, lookalikes } from './cssPairs';
import { parseColor } from './wcag';

/** Every readability test asks lookalikes() too: random specs, seeds, presets, neighbours. */
describe('buttons and states that mean different things', () => {
  const px = (hex: string) => parseColor(hex)!;

  it('the measure: red and pink are alike, red and green or grey are not, and paler is not different', () => {
    expect(distance(px('#ff8a80'), px('#ff8fb0'))).toBeLessThan(0.08);
    expect(distance(px('#ff8a80'), px('#ffa49c'))).toBeLessThan(0.05);
    expect(distance(px('#ff8a80'), px('#50d37a'))).toBeGreaterThan(0.15);
    expect(distance(px('#ff8a80'), px('#bebebe'))).toBeGreaterThan(0.08);
  });

  it('a red, pink, amber or green accent gives way for "always" and "working"; a blue one stays', () => {
    const base = PRESETS.find((p) => p.id === 'nebula')!;
    for (const mode of ['dark', 'light'] as const) {
      const make = (accent: string, accent2 = accent) => compileTheme({ ...base, mode, scene: undefined, colors: { ...base.colors, bg: mode === 'dark' ? '#101014' : '#fafafa', surface: mode === 'dark' ? '#1c1c22' : '#ffffff', text: mode === 'dark' ? '#f4f4f4' : '#111111', accent, accent2 } }).vars;
      for (const accent of ['#e3263a', '#ff5c8a', '#ff8a5c', '#e0a03a', '#3ddc7a', '#ff2d95', '#c9d63a']) expect(lookalikes(make(accent)), `${mode} ${accent}`).toEqual([]);
      const blue = make('#2f7bff');
      expect([blue['--always-text'], blue['--working']]).toEqual([blue['--accent-blue'], blue['--accent-blue']]);
      // The second accent steps in when it is free.
      const both = make('#e3263a', '#2f7bff');
      expect([both['--always-text'], both['--working']]).toEqual([both['--accent-purple'], both['--accent-purple']]);
      expect(lookalikes({ ...both, '--always-text': both['--accent-blue'] })).not.toEqual([]);
      expect(lookalikes({ ...both, '--working': both['--accent-blue'] })).not.toEqual([]);
    }
  });

  it('the stylesheet uses them: every working sign has the working colour, every error dot is a square', () => {
    const css = readFileSync('src/styles/theme-custom.css', 'utf8');
    const working = /((?:\.theme-custom [^{,]+,\s*)+\.theme-custom [^{,]+)\{ --accent-blue: var\(--working\)/.exec(css)![1];
    for (const c of ['.status-dot-working', '.status-line-working', '.mobile-session-activity', '.mobile-session-spinner', '.mission-tile__dot--working', '.tool-status-running']) expect(working).toContain(c);
    const square = /((?:\.theme-custom [^{,]+,\s*)+\.theme-custom [^{,]+)\{ border-radius: 0/.exec(css)![1];
    for (const c of ['.status-dot-red', '.mission-tile__dot--error']) expect(square).toContain(c);
  });
});
