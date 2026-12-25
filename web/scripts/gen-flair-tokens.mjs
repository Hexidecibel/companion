#!/usr/bin/env node
/**
 * Writes web/src/styles/flair-tokens.css: the Aurora flair tokens (--flair-*)
 * for the six classic themes x level. Off has no block on purpose: with no
 * --flair-* tokens every rule falls back to the flat look. The formulas and
 * palettes are in src/themes/flairTokens.ts, shared with the theme compiler.
 * Edit them there, then run:
 *
 *   node web/scripts/gen-flair-tokens.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformWithEsbuild } from 'vite';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const file = join(src, 'themes', 'flairTokens.ts');
const { code } = await transformWithEsbuild(readFileSync(file, 'utf8'), file, { sourcemap: false });
const { flairTokensCss } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const target = join(src, 'styles', 'flair-tokens.css');
writeFileSync(target, flairTokensCss());
console.log(`wrote ${target}`);
