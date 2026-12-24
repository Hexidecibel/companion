import { describe, expect, it } from 'vitest';
import samples from '../../../e2e/theme-shots/samples.json';
import { compileTheme } from '../compile';
import { CLASSIC_IDS, MAX_DESCRIPTION, MAX_NAME, isThemeId, validateSpec, type ThemeSpec } from '../spec';
import { lcg, randomSpec } from './randomSpec';

const good = samples[0] as ThemeSpec;
const EVIL = [
  'red; } body { display: none } .x {', '</style><script>alert(1)</script>', 'url(https://evil.invalid/x)', 'var(--x)', 'expression(1)',
  '@import "x"', '\\3c script', '*/', "');", '"', '__proto__', 'constructor', 'toString', '#fff', '#12345g', '#1234567', ' #123456', '#123456 ', '#123456\n',
  'dark ', 'DARK', '', 'x'.repeat(1_000_000), '\u0000', '\u202e', '１２３４５６',
];
const WRONG: unknown[] = [...EVIL, null, undefined, NaN, Infinity, -1, 1.5, 4, 1e99, true, [], {}, ['dark'], [['dark']], () => 'dark', Symbol('x'), 5n,
  { toString: () => 'dark' }, new String('dark'), new Date(0)];

describe('validateSpec', () => {
  it('accepts the samples and random specs, unchanged', () => {
    for (const s of samples) expect(validateSpec(s)).toEqual(s);
    const rnd = lcg(3);
    for (let i = 0; i < 200; i++) {
      const s = randomSpec(rnd, i);
      expect(validateSpec(JSON.parse(JSON.stringify(s)))).toEqual(s);
    }
  });

  it('refuses things that are not a spec', () => {
    for (const x of WRONG) expect(validateSpec(x)).toBeNull();
    for (const id of CLASSIC_IDS) expect(validateSpec({ ...good, id })).toBeNull();
    for (const key of Object.keys(good)) {
      const rest = { ...good } as Record<string, unknown>;
      delete rest[key];
      // Only these two are optional.
      if (key !== 'description' && key !== 'seed') expect(validateSpec(rest), key).toBeNull();
    }
  });

  it('hostile values in any field never reach the compiled theme', () => {
    const plain = JSON.stringify(compileTheme(good));
    let accepted = 0;
    const check = (input: unknown) => {
      const spec = validateSpec(input);
      if (!spec) return;
      accepted++;
      expect(Object.keys(spec).filter((k) => !(k in good) && !['scene', 'seed', 'terminal'].includes(k))).toEqual([]);
      const { name, description, ...rest } = spec;
      expect(Array.from(name).length).toBeLessThanOrEqual(MAX_NAME);
      expect(Array.from(description).length).toBeLessThanOrEqual(MAX_DESCRIPTION);
      // Whatever was let in is only in name and description, and those are not in the output.
      expect(JSON.stringify(rest)).toMatch(/^[\w"#{}[\]:,.-]*$/);
      if (rest.seed === undefined && !rest.scene && !rest.terminal) expect(JSON.stringify(compileTheme(spec)).split(spec.id).join(good.id)).toBe(plain);
    };
    for (const bad of WRONG) {
      for (const key of [...Object.keys(good), 'scene', 'seed', 'terminal', 'extra']) check({ ...good, [key]: bad });
      for (const key of Object.keys(good.colors)) expect(validateSpec({ ...good, colors: { ...good.colors, [key]: bad } })).toBeNull();
      expect(validateSpec({ ...good, terminal: Array(16).fill(bad) })?.terminal).toBeUndefined();
      expect(validateSpec({ ...good, scene: bad })?.scene).toBeUndefined();
    }
    expect(accepted).toBeGreaterThan(50);
  });

  it('takes only own data properties: no prototypes, getters or proxies', () => {
    expect(validateSpec(Object.create(good))).toBeNull();
    expect(validateSpec({ ...good, colors: Object.create(good.colors) })).toBeNull();
    expect(validateSpec(JSON.parse(`{"__proto__": ${JSON.stringify(good)}}`))).toBeNull();
    let ran = false;
    expect(validateSpec(Object.defineProperty({ ...good }, 'mode', { get: () => { ran = true; return 'dark'; } }))).toBeNull();
    expect(ran).toBe(false);
    expect(validateSpec(new Proxy({}, { getOwnPropertyDescriptor: () => { throw new Error('no'); } }))).toBeNull();
    const polluted = validateSpec(JSON.parse(JSON.stringify(good).replace('{', '{"__proto__":{"admin":true},')))!;
    expect((polluted as unknown as Record<string, unknown>).admin).toBeUndefined();
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it('cleans and cuts names without breaking an emoji or doing work on huge ones', () => {
    const name = (n: string) => validateSpec({ ...good, name: n })?.name;
    expect(name('  a \u202e b\n\tc ')).toBe('a b c');
    expect(name('Ночь 夜')).toBe('Ночь 夜');
    expect(name('\u{1F600}'.repeat(100))).toBe('\u{1F600}'.repeat(MAX_NAME));
    expect(name(' \u200b ')).toBeUndefined();
    for (const nothing of ['\u2800', '\u3164', '\u115f', '\u1160', '\uffa0']) expect(name(nothing.repeat(3))).toBeUndefined();
    const t = performance.now();
    name('x'.repeat(50_000_000));
    expect(performance.now() - t).toBeLessThan(200);
  });

  it('ids are plain words with single dashes', () => {
    for (const ok of ['nebula', 'c-1a2b', 'a']) expect(isThemeId(ok)).toBe(true);
    for (const no of ['midnight', 'A', '-a', 'a-', 'a--b', 'a b', 'a.b', 'a_b', '1a', '', 'a'.repeat(41), '__proto__', 7]) expect(isThemeId(no)).toBe(false);
  });
});
