// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('the refusal banner shows its whole text on a phone', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/global.css'), 'utf8');
  const rule = /\.fetch-error-banner-text \{([^}]*)\}/.exec(css)![1];
  expect(rule).toMatch(/white-space: normal/);
  expect(rule).toMatch(/overflow-wrap: anywhere/);
  expect(rule).not.toMatch(/nowrap|ellipsis/);
});
