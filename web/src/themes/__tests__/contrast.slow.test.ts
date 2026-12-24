// @vitest-environment node
import { expect, it } from 'vitest';
import { checkRandom } from './checkRandom';

// Four parts, so a failure names its seed and no single test runs long.
it.each([5, 77, 1234, 99991])('1,250 random specs keep every readability rule (seed %i)', (seed) => {
  expect(checkRandom(1250, seed)).toEqual([]);
}, 120_000);
