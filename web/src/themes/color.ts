/** Colour maths for the theme compiler: sRGB, OKLCH and WCAG luminance. No CSS here. */

/** Channels 0 to 255, whole numbers. */
export type Rgb = readonly [number, number, number];
/** Lightness 0 to 1, chroma 0 to about 0.37, hue in degrees. */
export interface Lch { l: number; c: number; h: number }

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const RAD = Math.PI / 180;

export function parseHex(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
export function toHex(c: Rgb): string {
  return `#${((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1)}`;
}

/** WCAG relative luminance, 0 to 1. */
export function luminance(c: Rgb): number {
  return 0.2126 * LINEAR[c[0]] + 0.7152 * LINEAR[c[1]] + 0.0722 * LINEAR[c[2]];
}
export function ratio(a: number, b: number): number {
  return a > b ? (a + 0.05) / (b + 0.05) : (b + 0.05) / (a + 0.05);
}
export function contrast(a: Rgb, b: Rgb): number {
  return ratio(luminance(a), luminance(b));
}

/** `top` with this alpha over `under`, as the browser mixes it. */
export function over(under: Rgb, top: Rgb, alpha: number): Rgb {
  return [0, 1, 2].map((i) => Math.round(under[i] + (top[i] - under[i]) * alpha)) as unknown as Rgb;
}

export function toLch(c: Rgb): Lch {
  const r = LINEAR[c[0]];
  const g = LINEAR[c[1]];
  const b = LINEAR[c[2]];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = Math.atan2(B, A) / RAD;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

const inGamut = (v: number) => v >= -0.0005 && v <= 1.0005;
const channel = (v: number) => {
  const x = v <= 0 ? 0 : v >= 1 ? 1 : v;
  return Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055));
};

/** The nearest colour a screen can show: chroma gives way, lightness and hue stay. */
export function fromLch({ l, c, h }: Lch): Rgb {
  if (l <= 0) return [0, 0, 0];
  if (l >= 1) return [255, 255, 255];
  const cos = Math.cos(h * RAD);
  const sin = Math.sin(h * RAD);
  const linear = (chroma: number): [number, number, number] => {
    const a = chroma * cos;
    const b = chroma * sin;
    const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
      4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
      -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
      -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
    ];
  };
  let rgb = linear(c);
  if (!rgb.every(inGamut)) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      if (linear(mid).every(inGamut)) lo = mid;
      else hi = mid;
    }
    rgb = linear(lo);
  }
  return [channel(rgb[0]), channel(rgb[1]), channel(rgb[2])];
}

/**
 * How far apart two colours look (OKLab), lightness counted half: small text
 * and dots are told apart by their colour, not by being a little paler.
 */
export function looksApart(a: Rgb, b: Rgb): number {
  const x = toLch(a);
  const y = toLch(b);
  const [ax, bx] = [x.h * RAD, y.h * RAD];
  return Math.hypot((x.l - y.l) / 2, x.c * Math.cos(ax) - y.c * Math.cos(bx), x.c * Math.sin(ax) - y.c * Math.sin(bx));
}

/** Shortest distance between two hues, 0 to 180. */
export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}
