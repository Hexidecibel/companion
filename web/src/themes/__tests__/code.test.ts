import { describe, expect, it } from 'vitest';
import { readThemeCode, themeCode } from '../code';
import { themeFromSeed } from '../endless';
import { PRESETS } from '../presets';
import { validateSpec, type ThemeSpec } from '../spec';
import { lcg, randomSpec } from './randomSpec';

const pack = (x: unknown) => `cmp1:${Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url')}`;
const look = ({ id: _id, ...rest }: ThemeSpec) => rest;
const read = (t: string) => { const r = readThemeCode(t); return 'spec' in r ? r.spec : r.error; };

describe('theme codes', () => {
  it('there and back, for every kind of theme, also with other scripts in the name', () => {
    const rnd = lcg(5);
    const all = [...PRESETS, ...Array.from({ length: 60 }, (_, i) => themeFromSeed(i)), ...Array.from({ length: 200 }, (_, i) => randomSpec(rnd, i)), { ...PRESETS[0], name: '雨の東京 \u{1F327} "é}{' }];
    for (const s of all) expect(look(read(themeCode(s)) as ThemeSpec)).toEqual(look(validateSpec(s)!));
    expect(themeCode(PRESETS[0])).toMatch(/^cmp1:[\w-]+$/);
  });

  it('survives messengers: line breaks, spaces, quotes, text around it, capitals', () => {
    for (const s of [PRESETS[0], PRESETS[7], themeFromSeed(9), themeFromSeed(10), themeFromSeed(11)]) {
      const c = themeCode(s);
      const body = c.slice(5);
      for (const text of [
        `  ${c}\n`, body.replace(/^/, 'cmp1:').replace(/(.{40})/g, '$1\n'), c.replace(/(.{17})/g, '$1 \u200b'), `"${c}"`, `<${c}>`, `Look at this!\n${c}\nIsn't it nice {really}?`,
        `${c} and so on`, `CMP1:${body}`, `cmp1: ${body}`, `> cmp1:\n> ${body}`.replace('\n> ', '\n'), `${c}==`, `\`\`\`\n${c}\n\`\`\``,
      ]) expect(look(read(text) as ThemeSpec), text.slice(0, 60)).toEqual(look(s));
    }
  });

  it('says what is wrong', () => {
    const c = themeCode(PRESETS[0]);
    expect(read('')).toContain('No theme code');
    expect(read('hello')).toContain('No theme code');
    for (const x of ['cmp1:', c.slice(0, 200), c.slice(0, -3), `cmp1:${c.slice(40)}`, 'cmp1:!!!!']) expect(read(x)).toContain('damaged');
    expect(read(c.replace('cmp1', 'cmp2'))).toContain('newer version');
    expect(read('x'.repeat(20_001))).toContain('too long');
    for (const x of [{}, { ...PRESETS[0], corners: 'spiky' }, { ...PRESETS[0], colors: { ...PRESETS[0].colors, bg: 'red' } }, { ...PRESETS[0], v: 2 }]) expect(read(pack(x))).toContain('valid theme');
  });

  it('a hostile code cannot pose as a built-in theme or carry anything else', () => {
    const s = read(pack({ ...PRESETS[0], id: 'noir', extra: 'url(x)', description: '</style><script>' })) as ThemeSpec;
    expect(s.id).toMatch(/^c-/);
    expect(s).not.toHaveProperty('extra');
    for (const x of ['{"__proto__":{"a":1}}', '[1]', 'null', '{'.repeat(9000), '"'.repeat(9000)]) expect(typeof read(pack(x))).toBe('string');
  });
});
