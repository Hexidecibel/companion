// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CARD_VARS, cardStyle, readyCard, requestCard } from '../cards';
import { compileTheme } from '../compile';
import { PRESETS } from '../presets';

describe('theme cards', () => {
  it('set every variable the picture uses, and no other', () => {
    const css = readFileSync('src/styles/theme-gallery.css', 'utf8');
    const used = new Set([...css.matchAll(/^\.tc[^{]*\{([^}]*)\}/gm)].flatMap((m) => [...m[1].matchAll(/var\((--[\w-]+)/g)].map((v) => v[1])));
    expect(used.size).toBeGreaterThan(25);
    expect([...used].filter((v) => !(CARD_VARS as readonly string[]).includes(v))).toEqual([]);
    expect(CARD_VARS.filter((v) => !used.has(v))).toEqual([]);
  });

  it('have a value for each of them, or none on purpose when Flair is off', () => {
    const gone = CARD_VARS.filter((v) => !(v in cardStyle(compileTheme(PRESETS[0]), 'off')));
    expect(gone.every((v) => v.startsWith('--flair-'))).toBe(true);
    expect(cardStyle(compileTheme(PRESETS[0]), 'full')).toHaveProperty('--flair-bg-glow');
  });

  it('are compiled later, once, and not at all when the card is gone', async () => {
    let told = 0;
    const cancel = requestCard(PRESETS[1], 'full', () => { told += 100; });
    cancel();
    await new Promise<void>((go) => { requestCard(PRESETS[0], 'full', () => { told++; go(); }); });
    expect(told).toBe(1);
    expect(readyCard(PRESETS[0], 'full')).not.toBeNull();
    expect(readyCard(PRESETS[1], 'full')).toBeNull();
  });
});
