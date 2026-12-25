// @vitest-environment node
import { expect, it } from 'vitest';
import { compileTheme } from '../compile';
import { isGoodTheme, themeFromSeed } from '../endless';
import { failures } from './cssPairs';

// 5,000 seeds in four parts: every readability rule after compiling (Flair levels in turn), and good taste as a rule can tell.
it.each([1, 2, 3, 4])('1,250 seeds are readable and good (part %i)', (part) => {
  const bad: string[] = [];
  for (let i = 0; i < 1250 && bad.length < 10; i++) {
    const seed = (part * 0x10000000 + Math.imul(i, 0x9e3779b1)) >>> 0;
    const spec = themeFromSeed(seed);
    if (!isGoodTheme(spec)) bad.push(`not good: ${JSON.stringify(spec)}`);
    const c = compileTheme(spec);
    for (const f of failures({ ...c.vars, ...[{}, c.flair.subtle, c.flair.full][i % 3] })) bad.push(`${seed}: ${f}`);
  }
  expect(bad).toEqual([]);
}, 120_000);
