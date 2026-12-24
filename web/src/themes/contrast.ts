/**
 * The readability rules. A colour that fails is moved in lightness until it
 * passes; a theme is never rejected. The tests check the result with their own
 * colour maths (themes/__tests__/wcag.ts), not with this file.
 */
import { fromLch, luminance, over, ratio, type Lch, type Rgb } from './color';

export const MIN = { main: 7, normal: 4.5, muted: 3 } as const;
/** A little more than asked: rounding, and a wash over two surfaces of equal luminance but another hue differs slightly. */
const MARGIN = 1.04;

/**
 * Every background one kind of text can be on. Only the darkest and the
 * lightest matter: contrast depends on nothing else.
 */
export class Backdrop {
  lo = 1;
  hi = 0;
  constructor(colors: readonly Rgb[] = []) {
    this.add(...colors);
  }
  add(...colors: readonly Rgb[]): this {
    for (const c of colors) {
      const y = luminance(c);
      if (y < this.lo) this.lo = y;
      if (y > this.hi) this.hi = y;
    }
    return this;
  }
  /** These surfaces, plain and with a tint of up to `alpha` over them. */
  static tinted(surfaces: readonly Rgb[], tints: readonly [Rgb, number][]): Backdrop {
    const b = new Backdrop(surfaces);
    for (const s of surfaces) for (const [tint, alpha] of tints) b.add(over(s, tint, alpha));
    return b;
  }
  /** The lowest contrast this colour has on any of them. */
  worst(c: Rgb): number {
    const y = luminance(c);
    // Between the two ends the text would vanish somewhere.
    return y > this.lo && y < this.hi ? 1 : Math.min(ratio(y, this.lo), ratio(y, this.hi));
  }
}

/**
 * The colour nearest to `want` in lightness that reaches `min` everywhere on
 * `on`. `lighter` says which way to look (light text on dark, or the reverse).
 * If even white or black does not reach it, that end is returned: the caller
 * has to keep the backdrop narrow enough.
 */
export function readable(want: Lch, on: Backdrop, min: number, lighter: boolean): Rgb {
  const goal = min * MARGIN;
  const good = (c: Rgb) => {
    const y = luminance(c);
    return lighter ? y > on.hi && ratio(y, on.hi) >= goal : y < on.lo && ratio(y, on.lo) >= goal;
  };
  const start = fromLch(want);
  if (good(start)) return start;
  let bad = want.l;
  let ok = lighter ? 1 : 0;
  let best = fromLch({ ...want, l: ok });
  for (let i = 0; i < 10; i++) {
    const mid = (bad + ok) / 2;
    const c = fromLch({ ...want, l: mid });
    if (good(c)) {
      ok = mid;
      best = c;
    } else bad = mid;
  }
  return best;
}
