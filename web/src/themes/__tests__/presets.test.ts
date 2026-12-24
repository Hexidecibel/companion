// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileTheme } from '../compile';
import { LIGHT, PRESETS, SHOWPIECES, STYLED } from '../presets';
import showpieces from '../presets/showpieces.json';
import styled from '../presets/styled.json';
import { COLOR_KEYS } from '../spec';
import { failures } from './cssPairs';

describe('the hand-made themes', () => {
  it('are all valid, with ids of their own', () => {
    const files = [...showpieces, ...styled];
    expect(PRESETS.length).toBe(files.length);
    expect(STYLED.length + LIGHT.length).toBe(8);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(files.length);
    // Validation changed nothing, so a kept preset equals its file.
    PRESETS.forEach((p, i) => { for (const k of COLOR_KEYS) expect(p.colors[k]).toBe(files[i].colors[k]); });
  });

  it('every showpiece has a scene of its own, a seed, and a dark page; no other theme has one', () => {
    expect(new Set(SHOWPIECES.map((s) => s.scene)).size).toBe(showpieces.length);
    for (const s of SHOWPIECES) expect([s.mode, typeof s.scene, typeof s.seed]).toEqual(['dark', 'string', 'number']);
    expect([...STYLED, ...LIGHT].filter((s) => s.scene)).toEqual([]);
  });

  it.each(PRESETS.map((p) => [p.id, p] as const))('%s keeps every readability rule at each Flair level', (_, spec) => {
    const c = compileTheme(spec);
    for (const flair of [{}, c.flair.subtle, c.flair.full]) expect(failures({ ...c.vars, ...flair })).toEqual([]);
  });

  it('differ in more than colour: no two share texture, font and bubbles', () => {
    const shape = [...STYLED, ...LIGHT].map((p) => [p.mode, p.texture, p.font].join());
    expect(new Set(shape).size).toBe(8);
  });
});
