// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAnsiLine } from '../ansiParser';

const ESC = '\u001b';
const span = (codes: string) => parseAnsiLine(`${ESC}[${codes}mx`)[0];

describe('ansiParser colours', () => {
  it('the 16 named colours follow the theme', () => {
    for (let i = 0; i < 8; i++) {
      expect(span(`${30 + i}`).color).toBe(`var(--ansi-${i})`);
      expect(span(`${40 + i}`).bgColor).toBe(`var(--ansi-${i})`);
      expect(span(`${90 + i}`).color).toBe(`var(--ansi-${i + 8})`);
      expect(span(`${100 + i}`).bgColor).toBe(`var(--ansi-${i + 8})`);
    }
    expect(span('38;5;3').color).toBe('var(--ansi-3)');
    expect(span('48;5;12').bgColor).toBe('var(--ansi-12)');
  });

  it('the cube, the greys and true colour stay what the program asked for', () => {
    expect(span('38;5;196').color).toBe('#ff0000');
    expect(span('38;5;232').color).toBe('#080808');
    expect(span('48;2;1;2;255').bgColor).toBe('#0102ff');
  });

  it('the defaults are the colours the terminal always had', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/theme-tokens.css'), 'utf8');
    const values = Array.from({ length: 16 }, (_, i) => css.match(new RegExp(`--ansi-${i}: (#\\w+);`))?.[1]);
    expect(values).toEqual([
      '#484f58', '#ff7b72', '#3fb950', '#d29922', '#58a6ff', '#bc8cff', '#39d2d2', '#c9d1d9',
      '#6e7681', '#ffa198', '#56d364', '#e3b341', '#79c0ff', '#d2a8ff', '#56d4dd', '#f0f6fc',
    ]);
  });
});
