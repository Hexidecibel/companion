// @vitest-environment node
import { expect, it } from 'vitest';
import { flairTokensCss } from '../flairTokens';
import { readStyle } from './cssPairs';

it('gives exactly the committed flair-tokens.css for the classic six', () => {
  expect(flairTokensCss()).toBe(readStyle('flair-tokens.css'));
});
