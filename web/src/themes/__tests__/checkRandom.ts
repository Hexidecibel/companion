import { compileTheme } from '../compile';
import { failures } from './cssPairs';
import { lcg, randomSpec } from './randomSpec';

/** Compiles `n` random valid specs, Flair levels in turn; returns the broken rules (at most 20) with the spec. */
export function checkRandom(n: number, seed: number): string[] {
  const rnd = lcg(seed);
  const out: string[] = [];
  for (let i = 0; i < n && out.length < 20; i++) {
    const spec = randomSpec(rnd, i);
    const c = compileTheme(spec);
    const flair = [{}, c.flair.subtle, c.flair.full][i % 3];
    for (const f of failures({ ...c.vars, ...flair })) out.push(`${f}  spec ${JSON.stringify(spec)}`);
  }
  return out;
}
