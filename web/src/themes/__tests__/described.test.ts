import { describe, expect, it } from 'vitest';
import { compileTheme } from '../compile';
import { difference, isGoodTheme, TOO_ALIKE } from '../endless';
import { validateSpec } from '../spec';
import { threeOf } from '../tweak';
import answers from './fixtures/described.json';

/**
 * What a real model (claude-haiku-4-5, December 2026, daemon/scripts/theme-probe.js)
 * answered to ten descriptions, as the daemon passed it on: vague, precise,
 * contradictory, German, rude, colourless, and one that gives it orders.
 */
describe('ten real answers', () => {
  it.each(answers.map((a) => [a.description, a.themes] as const))('%s', (description, themes) => {
    const three = threeOf(themes);
    expect(three).toHaveLength(3);
    // Shown is what the model made, not only offline stand-ins.
    expect(three.map((s) => s.name)).toEqual(themes.map((t) => t.name));
    for (const s of three) {
      expect(validateSpec(JSON.parse(JSON.stringify(s)))).toEqual(s);
      // The taste rules ask for colour; somebody who wants none gets none.
      if (description !== 'only black and white, no colour at all') expect(isGoodTheme(s), s.name).toBe(true);
      expect(() => compileTheme(s)).not.toThrow();
    }
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) expect(difference(three[i], three[j]), `${three[i].name} / ${three[j].name}`).toBeGreaterThanOrEqual(TOO_ALIKE);
  });
});
