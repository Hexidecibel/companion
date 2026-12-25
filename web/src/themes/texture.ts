/**
 * Background textures: CSS gradients or a small seamless SVG tile, written here
 * and coloured from the theme. Text sits on them, so each one gets a light
 * budget (`limit`): no pixel, also where lines cross, goes past that luminance.
 */
import { luminance, over, toHex, type Rgb } from './color';
import type { TextureId, TextureStrength } from './spec';

export interface Texture {
  image: string;
  size: string;
  /** The background colour at its most extreme pixels. */
  worst: Rgb[];
}

export interface TextureInput {
  bg: Rgb;
  /** Accent, second accent, spark: already on the readable side of the background. */
  inks: readonly [Rgb, Rgb, Rgb];
  /** Luminance no pixel may pass: above bg in a dark theme, below it in a light one. */
  limit: number;
  strength: TextureStrength;
  seed: number;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r1 = (x: number) => Math.round(x * 10) / 10;
const rgba = (c: Rgb, a: number) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${r3(a)})`;

/** Small, fast and the same on every machine (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** All layers at full strength on one pixel. */
function stack(bg: Rgb, layers: readonly [Rgb, number][]): Rgb {
  return layers.reduce<Rgb>((under, [ink, a]) => over(under, ink, a), bg);
}

/** The largest factor (up to `max`) for which `layers` on top of each other stay within the limit. */
export function strongest(bg: Rgb, layers: readonly [Rgb, number][], limit: number, max = 1): number {
  const up = limit >= luminance(bg);
  const fits = (k: number) => {
    const y = luminance(stack(bg, layers.map(([ink, a]) => [ink, r3(a * k)])));
    return up ? y <= limit : y >= limit;
  };
  if (fits(max)) return max;
  let lo = 0;
  let hi = max;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** An SVG tile as a data URI. Only what our own code writes goes in: numbers and #rrggbb. */
function tile(w: number, h: number, body: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`;
  return `url("data:image/svg+xml,${svg.replace(/[%<>#()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}")`;
}

/** Share of the budget per strength. The rest is for the flair glow on top. */
const SHARE = [0, 0.32, 0.55, 0.78] as const;

export function makeTexture(id: TextureId, input: TextureInput): Texture {
  const { bg, inks, seed, strength } = input;
  if (id === 'none' || strength === 0) return { image: 'none', size: 'auto', worst: [bg] };
  const y0 = luminance(bg);
  // Steps of equal strength to the eye: share the cube root (about the lightness), not the light itself.
  const limit = (Math.cbrt(y0) + (Math.cbrt(input.limit) - Math.cbrt(y0)) * SHARE[strength]) ** 3;
  const [a, b, c] = inks;
  /** Layers with relative strengths, scaled to the budget; returns their final alphas. */
  const fit = (layers: [Rgb, number][], max = 0.9): { alpha: number[]; worst: Rgb[] } => {
    const k = strongest(bg, layers, limit, max / Math.max(...layers.map((l) => l[1])));
    const alpha = layers.map((l) => r3(l[1] * k));
    return { alpha, worst: [bg, stack(bg, layers.map((l, i) => [l[0], alpha[i]]))] };
  };
  const rnd = random(seed);

  switch (id) {
    case 'aurora': {
      const { alpha, worst } = fit([[a, 1], [b, 0.8], [c, 0.6]]);
      const at = () => `${Math.round(5 + rnd() * 90)}%`;
      const blob = (ink: Rgb, al: number, w: number, h: number, y: string) =>
        `radial-gradient(${w}% ${h}% at ${at()} ${y}, ${rgba(ink, al)} 0%, ${rgba(ink, al * 0.45)} 38%, transparent 72%)`;
      return {
        image: [blob(c, alpha[2], 60, 34, '96%'), blob(b, alpha[1], 70, 46, `${Math.round(30 + rnd() * 30)}%`), blob(a, alpha[0], 85, 50, '2%')].join(', '),
        size: 'auto', worst,
      };
    }
    case 'grid': {
      // Fine lines start beside the main ones and one path never doubles itself: no pixel gets two inks, so the lines may be strong.
      const { alpha, worst } = fit([[a, 1]], 0.8);
      const fine = [24.5, 48.5, 72.5, 96.5].map((x) => `M${x} 1v119M1 ${x}h119`).join('');
      return {
        image: tile(120, 120, `<path d='${fine}' fill='none' stroke='${toHex(a)}' opacity='${r3(alpha[0] * 0.42)}'/><path d='M0 .5h120M.5 1v119' fill='none' stroke='${toHex(a)}' opacity='${alpha[0]}'/>`),
        size: '120px 120px', worst,
      };
    }
    case 'scanlines': {
      const { alpha, worst } = fit([[a, 1], [a, 0.5]]);
      return {
        image: `repeating-linear-gradient(0deg, ${rgba(a, alpha[0])} 0px, ${rgba(a, alpha[0])} 1px, transparent 1px, transparent 4px), radial-gradient(90% 70% at 50% 42%, ${rgba(a, alpha[1])} 0%, transparent 100%)`,
        size: 'auto', worst,
      };
    }
    case 'grain': {
      const { alpha, worst } = fit([[a, 1]], 0.5);
      const ink = a.map((v) => r3(v / 255));
      // Noise becomes the alpha of one flat colour: at most `alpha`, whatever the noise does.
      return {
        image: tile(180, 180,
          `<filter id='n' x='0' y='0' width='100%' height='100%' color-interpolation-filters='sRGB'><feTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='2' seed='${1 + (seed % 97)}' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 ${ink[0]} 0 0 0 0 ${ink[1]} 0 0 0 0 ${ink[2]} 2.6 0 0 0 -.95'/></filter><rect width='180' height='180' filter='url(#n)' opacity='${alpha[0]}'/>`),
        size: '180px 180px', worst,
      };
    }
    case 'stars': {
      // Dots never overlap: each has a cell of its own.
      const { alpha, worst } = fit([[a, 1]], 1);
      const one = fit([[b, 1]], 1);
      const two = fit([[c, 1]], 1);
      const by = [[a, alpha[0]], [b, one.alpha[0]], [c, two.alpha[0]]] as const;
      const paths = ['', '', '', '', '', ''];
      const sparkles = ['', '', ''];
      for (let y = 0; y < 9; y++) {
        for (let x = 0; x < 9; x++) {
          if (rnd() < 0.18) continue;
          const px = Math.round(x * 40 + 5 + rnd() * 30);
          const py = Math.round(y * 40 + 5 + rnd() * 30);
          const ink = Math.floor(rnd() * 3);
          if (rnd() < 0.09) sparkles[ink] += `M${px - 5} ${py}h10M${px} ${py - 5}v10`;
          else paths[ink + (rnd() < 0.3 ? 3 : 0)] += `M${px} ${py}h0`;
        }
      }
      const body = paths.map((d, i) => d && `<path d='${d}' stroke='${toHex(by[i % 3][0])}' stroke-width='${i > 2 ? 3.8 : 2}' opacity='${by[i % 3][1]}'/>`)
        .concat(sparkles.map((d, i) => d && `<path d='${d}' stroke='${toHex(by[i][0])}' stroke-width='1.5' opacity='${by[i][1]}'/>`)).join('');
      return { image: tile(360, 360, `<g fill='none' stroke-linecap='round'>${body}</g>`), size: '360px 360px', worst: [...worst, ...one.worst, ...two.worst] };
    }
    case 'contours': {
      // In the second accent, like the brown lines on a map with green woods.
      const { alpha, worst } = fit([[b, 1]], 0.8);
      return {
        // Every third line is thicker, as on a map.
        image: tile(480, 480, `<g fill='none' stroke='${toHex(b)}' stroke-linecap='round' opacity='${alpha[0]}'>${contourPath(seed).map((d, i) => `<path d='${d}' stroke-width='${i ? 2.2 : 1}'/>`).join('')}</g>`),
        size: '480px 480px', worst,
      };
    }
    case 'waves': {
      // One path per colour, rows far enough apart not to touch.
      const { alpha, worst } = fit([[a, 1]], 0.8);
      const other = fit([[b, 1]], 0.8);
      const amp = 7 + Math.round(rnd() * 6);
      const row = (y: number) => `M-30 ${y}q30 ${-2 * amp} 60 0t60 0t60 0`;
      const line = (ys: number[], ink: Rgb, al: number) => `<path d='${ys.map(row).join('')}' stroke='${toHex(ink)}' opacity='${al}'/>`;
      return {
        image: tile(120, 72, `<g fill='none' stroke-width='1.4'>${line([0, 36, 72], a, alpha[0])}${line([18, 54], b, other.alpha[0])}</g>`),
        size: '120px 72px', worst: [...worst, ...other.worst],
      };
    }
    case 'halftone': {
      // The second accent: a theme with one loud colour keeps quiet dots.
      const { alpha, worst } = fit([[b, 1]], 0.8);
      const widths = ['', '', '', '', ''];
      const phase = rnd() * Math.PI * 2;
      for (let y = 0; y < 24; y++) {
        for (let x = 0; x < 12; x++) {
          const px = x * 20 + (y % 2) * 10 + 5;
          const wave = Math.sin(((px + y * 10) / 240) * Math.PI * 2 + phase) + Math.sin(((px - y * 10) / 240) * Math.PI * 2);
          widths[Math.min(4, Math.floor((wave + 2) * 1.25))] += `M${px} ${y * 10 + 5}h0`;
        }
      }
      const body = widths.map((d, i) => d && `<path d='${d}' stroke-width='${r1(1.2 + i * 1.35)}'/>`).join('');
      return { image: tile(240, 240, `<g fill='none' stroke='${toHex(b)}' stroke-linecap='round' opacity='${alpha[0]}'>${body}</g>`), size: '240px 240px', worst };
    }
  }
}

const contours = new Map<number, readonly [string, string]>();

/** Height lines of a smooth landscape that repeats every 480 px (marching squares): the thin ones and the thick ones. */
function contourPath(seed: number): readonly [string, string] {
  const hit = contours.get(seed);
  if (hit) return hit;
  const rnd = random(seed);
  const N = 40;
  const waves = Array.from({ length: 7 }, () => {
    const fx = Math.round(rnd() * 4) - 2;
    const fy = Math.round(rnd() * 4) - 2;
    return { fx: fx || (fy ? 0 : 1), fy, p: rnd() * Math.PI * 2, a: 1 / (0.7 + Math.hypot(fx, fy)) };
  });
  const h = new Float64Array(N * N);
  let min = Infinity;
  let max = -Infinity;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let v = 0;
      for (const w of waves) v += w.a * Math.sin(((w.fx * x + w.fy * y) / N) * Math.PI * 2 + w.p);
      h[y * N + x] = v;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
  }
  const S = 480 / N;
  const d: [string, string] = ['', ''];
  for (let level = 1; level < 11; level++) {
    const z = min + ((max - min) * level) / 11;
    // Segments by their start point, joined into long lines.
    const next = new Map<string, [string, string][]>();
    const add = (p: string, q: string) => {
      for (const [s, e] of [[p, q], [q, p]]) next.set(s, [...(next.get(s) ?? []), [s, e]]);
    };
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const v = [h[y * N + x], h[y * N + ((x + 1) % N)], h[((y + 1) % N) * N + ((x + 1) % N)], h[((y + 1) % N) * N + x]];
        const cut: string[] = [];
        const at = (i: number, j: number, px: number, py: number, dx: number, dy: number) => {
          if (v[i] < z === v[j] < z) return;
          const t = (z - v[i]) / (v[j] - v[i]);
          cut.push(`${Math.round((px + dx * t) * S)} ${Math.round((py + dy * t) * S)}`);
        };
        at(0, 1, x, y, 1, 0);
        at(1, 2, x + 1, y, 0, 1);
        at(3, 2, x, y + 1, 1, 0);
        at(0, 3, x, y, 0, 1);
        for (let i = 0; i + 1 < cut.length; i += 2) if (cut[i] !== cut[i + 1]) add(cut[i], cut[i + 1]);
      }
    }
    for (const start of next.keys()) {
      let at = start;
      let line = '';
      for (;;) {
        const step = next.get(at)?.pop();
        if (!step) break;
        const back = next.get(step[1]);
        const twin = back?.findIndex((s) => s[1] === at) ?? -1;
        if (twin >= 0) back!.splice(twin, 1);
        const [x0, y0] = at.split(' ').map(Number);
        const [x1, y1] = step[1].split(' ').map(Number);
        const dy = y1 - y0;
        line += `${x1 - x0}${dy < 0 ? '' : ' '}${dy} `;
        at = step[1];
      }
      if (line) d[level % 3 ? 0 : 1] += `M${start}l${line.trim()}`;
    }
  }
  if (contours.size > 40) contours.clear();
  contours.set(seed, d);
  return d;
}
