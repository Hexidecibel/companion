/**
 * Colour maths for the tests only, written straight from the WCAG text and the
 * CSS compositing rules. It must not import anything from src/themes: a mistake
 * in the compiler's maths would otherwise hide itself.
 */
export type Px = [number, number, number, number];

export function parseColor(s: string): Px | null {
  const v = s.trim().toLowerCase();
  const h = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(v);
  if (h) return [Number(`0x${h[1]}`), Number(`0x${h[2]}`), Number(`0x${h[3]}`), 1];
  if (v === 'transparent') return [0, 0, 0, 0];
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(v);
  return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null;
}

/** Source-over in sRGB, as browsers do it. The bottom must be opaque. */
export function mix(top: Px, bottom: Px): Px {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1) as Px;
}

function lin(v8: number): number {
  const s = v8 / 255;
  if (s <= 0.03928) return s / 12.92;
  return Math.pow((s + 0.055) / 1.055, 2.4);
}
export function lum(c: Px): number {
  return lin(c[0]) * 0.2126 + lin(c[1]) * 0.7152 + lin(c[2]) * 0.0722;
}
export function wcag(fg: Px, bg: Px): number {
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Hue in OKLCH degrees, and chroma, for the status ranges. */
export function okHue(c: Px): { h: number; c: number; l: number } {
  const [r, g, b] = [lin(c[0]), lin(c[1]), lin(c[2])];
  const l = Math.pow(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 1 / 3);
  const m = Math.pow(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 1 / 3);
  const s = Math.pow(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b, 1 / 3);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { h: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, c: Math.sqrt(x * x + y * y), l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s };
}
