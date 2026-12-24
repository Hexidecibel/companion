// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileTheme } from '../compile';
import { LIGHT, PRESETS, STYLED } from '../presets';
import styled from '../presets/styled.json';
import { COLOR_KEYS } from '../spec';
import { failures } from './cssPairs';

describe('the hand-made themes', () => {
  it('are all valid, eight, with ids of their own', () => {
    expect(PRESETS.length).toBe(styled.length);
    expect(STYLED.length + LIGHT.length).toBe(8);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(8);
    // Validation changed nothing, so a kept preset equals its file.
    PRESETS.forEach((p, i) => { for (const k of COLOR_KEYS) expect(p.colors[k]).toBe(styled[i].colors[k]); });
  });

  it.each(PRESETS.map((p) => [p.id, p] as const))('%s keeps every readability rule at each Flair level', (_, spec) => {
    const c = compileTheme(spec);
    for (const flair of [{}, c.flair.subtle, c.flair.full]) expect(failures({ ...c.vars, ...flair })).toEqual([]);
  });

  it('differ in more than colour: no two share texture, font and bubbles', () => {
    const shape = PRESETS.map((p) => [p.mode, p.texture, p.font].join());
    expect(new Set(shape).size).toBe(8);
  });
});
