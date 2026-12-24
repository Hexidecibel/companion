/**
 * Turns a ThemeSpec into the value of every CSS variable a theme has
 * (variables.css, theme-tokens.css) and the flair tokens. Pure: no DOM, no
 * clock, no randomness beyond the seed. No value refers to another variable,
 * so the result works on any element, not only on :root (gallery cards).
 *
 * How it goes: first the surfaces, on a short ladder of lightness; then every
 * kind of text is moved until it passes on all backgrounds the stylesheets put
 * under it (docs/themes.md lists them). The rules win over the wish.
 */
import { SCENE_CAP } from './scenes/look';
import { looksApart, fromLch, hueDistance, luminance, over, parseHex, ratio, toHex, toLch, type Lch, type Rgb } from './color';
import { Backdrop, MIN, readable } from './contrast';
import { flairTokens, type FlairOptions, type FlairPalette } from './flairTokens';
import { FONT_SETS } from './fonts';
import type { SceneLook } from './scenes/look';
import { makeTexture, strongest } from './texture';
import type { Corners, ThemeSpec } from './spec';

export type ThemeVars = Record<string, string>;
export type FlairId = 'off' | 'subtle' | 'full';
export type StatusId = 'waiting' | 'error' | 'running';

export interface CompiledTheme {
  id: string;
  mode: 'dark' | 'light';
  motion: ThemeSpec['motion'];
  /** Every variable except the flair ones. */
  vars: ThemeVars;
  /** Added on top at that Flair level; Off has none, as with the classic themes. */
  flair: { subtle: ThemeVars; full: ThemeVars };
  /** Status colours the accent is close to: those get a second sign besides the colour. */
  near: StatusId[];
  /** The living background, or null. Only dark themes have one: a scene is light on black. */
  scene: SceneLook | null;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const channels = (c: Rgb) => `${c[0]}, ${c[1]}, ${c[2]}`;
const rgba = (c: Rgb, a: number) => `rgba(${channels(c)}, ${a})`;
const WHITE: Rgb = [255, 255, 255];

/** The hue each status keeps in every theme (OKLCH degrees; allowed: 60-95, 10-35, 135-165). */
export const STATUS_HUES: Record<StatusId, number> = { waiting: 74, error: 25, running: 151 };
/** An accent this close to a status hue is not told apart by colour alone. */
export const NEAR_DEGREES = 25;
/** Colours of two buttons or states next to each other are at least this far apart (`looksApart`). */
const APART = 0.09;
/** Below this chroma a colour is a grey: its hue says nothing. */
const GREY = 0.035;

/**
 * The page glow is three soft lights in different places (bg-glow in
 * flairTokens.ts), so they never add up in full. Each entry: the share of
 * spark, second accent and accent at one spot; only spots no other spot beats.
 */
const GLOW_SPOTS: [number, number, number][] = (() => {
  const lights = [[56, 80, 52, 30, 0.74], [76, 36, 44, 30, 0.72], [30, 22, 48, 34, 0.72]];
  let best: [number, number, number][] = [];
  for (let y = 0; y <= 100; y += 1.5) {
    for (let x = 0; x <= 100; x += 1.5) {
      const p = lights.map(([cx, cy, rx, ry, end]) => Math.min(1, 1.03 * Math.max(0, 1 - Math.hypot((x - cx) / rx, (y - cy) / ry) / end))) as [number, number, number];
      if (best.some((q) => q.every((v, i) => v >= p[i]))) continue;
      best = best.filter((q) => !p.every((v, i) => v >= q[i]));
      best.push(p);
    }
  }
  // Nearly the same spot twice says nothing new.
  return best.filter((p, i) => !best.slice(0, i).some((q) => q.every((v, k) => Math.abs(v - p[k]) < 0.06)));
})();

/** The brightest any colour channel of a scene can be; its shader clamps to it (scenes/common.ts). */
export { SCENE_CAP };
/** Chat, code, cards and rows over a scene are at least this solid. */
export const SCENE_PANEL = 0.9;

const RADII = { '2xs': 2, 'xs-in': 3, xs: 4, 'sm-in': 5, sm: 6, 'md-in': 7, md: 8, 'lg-in': 9, lg: 10, 'xl-in': 11, xl: 12, '2xl-in': 13, '2xl': 14, '3xl-in': 15, '3xl': 16, '4xl': 18, '5xl': 20, '6xl': 22, '7xl': 32 };
const CORNER: Record<Corners, (px: number) => number> = {
  sharp: (px) => (px >= 9 ? 1 : 0),
  soft: (px) => px,
  // Small parts must stay recognisable (a checkbox is no radio button).
  round: (px) => (px < 5 ? px + 1 : Math.round(px * 1.55)),
};

export function compileTheme(spec: ThemeSpec): CompiledTheme {
  const dark = spec.mode === 'dark';
  /** Which way "more visible" lies: up in a dark theme, down in a light one. */
  const up = dark ? 1 : -1;
  const vars: ThemeVars = {};
  const set = (name: string, c: Rgb) => { vars[`--${name}`] = toHex(c); };
  const setBoth = (name: string, c: Rgb) => { set(name, c); vars[`--${name}-rgb`] = channels(c); };
  const setRgb = (name: string, c: Rgb) => { vars[`--${name}-rgb`] = channels(c); };

  const given = Object.fromEntries(Object.entries(spec.colors).map(([k, v]) => [k, toLch(parseHex(v))])) as Record<keyof ThemeSpec['colors'], Lch>;
  const { accent: A, accent2: B, spark: C } = given;

  vars['--scheme'] = spec.mode;

  // ---- Surfaces -----------------------------------------------------------
  const calm = (c: Lch, l: number): Rgb => fromLch({ l, c: Math.min(c.c, dark ? 0.1 : 0.045), h: c.h });
  const bgL = dark ? clamp(given.bg.l, 0, 0.262) : clamp(given.bg.l, 0.935, 0.995);
  let cardL = dark ? clamp(given.surface.l, 0.1, 0.297) : clamp(given.surface.l, 0.935, 1);
  // A bubble or a card has to be seen on the page.
  if (dark) cardL = Math.max(cardL, bgL + 0.035);
  else if (Math.abs(cardL - bgL) < 0.018) {
    // Lighter if that was meant and there is room: a darker card on a cream page looks dirty.
    cardL = bgL <= (given.surface.l >= given.bg.l ? 0.984 : 0.97) ? Math.min(1, bgL + 0.03) : bgL - 0.022;
  }
  const step = (n: number) => (dark ? cardL : Math.min(cardL, bgL)) + up * n;
  const bg = calm(given.bg, bgL);
  const card = calm(given.surface, cardL);
  // On a light page these steps are greys: a white surface borrows the tint of the page, or they look dirty.
  const tone = dark || given.surface.c > given.bg.c ? given.surface : given.bg;
  const shadeOf = (n: number, more: number) => calm({ ...tone, c: dark ? tone.c + more : Math.max(tone.c * 1.7, 0.006) + more }, step(n));
  const raised = shadeOf(dark ? 0.04 : 0.032, 0);
  const hover = shadeOf(dark ? 0.072 : 0.062, 0);
  const line = shadeOf(dark ? 0.09 : 0.085, 0.012);
  const deep = calm(given.bg, dark ? bgL * 0.72 : Math.max(0.93, bgL - 0.015));

  /** The accents as a wash: middle lightness, so text on the wash stays readable. */
  const wash = (c: Lch): Rgb => fromLch({ ...c, l: dark ? clamp(c.l, 0.5, 0.63) : clamp(c.l, 0.55, 0.72) });
  const washA = wash(A);
  const washB = wash(B);
  const washC = wash(C);
  const tinted = over(bg, washA, 0.07);
  const tinted2 = over(bg, washB, 0.1);
  const head = over(card, washA, dark ? 0.09 : 0.06);
  const head2 = over(card, washB, dark ? 0.09 : 0.06);

  const plain = [deep, bg, card, raised, tinted, tinted2, head, head2];
  const under = [...plain, hover, line];

  // ---- Page texture and glow: together never past the hover surface --------
  const limit = luminance(hover);
  // The glow is wide and soft, never a line behind a letter: it may be brighter than the texture.
  const glowLimit = dark
    ? Math.max(limit, luminance(fromLch({ l: Math.min(0.365, cardL + 0.15), c: 0, h: 0 })))
    : Math.min(limit, luminance(shadeOf(0.085, 0)));
  const inkL = dark ? 0.78 : 0.5;
  const ink = (c: Lch): Rgb => fromLch({ ...c, l: inkL });
  const glowInks: [Rgb, number][] = [[washC, 0.24], [washB, 0.34], [washA, 0.42]];
  /** What the glow makes of one colour, at the spots where its three lights are strongest together. */
  const glowOn = (under: Rgb, k: number): Rgb[] =>
    GLOW_SPOTS.map((spot) => glowInks.reduce<Rgb>((u, [c, a], i) => over(u, c, Math.round(a * k * 1000) / 1000 * spot[i]), under));
  const glowFor = (under: Rgb, max: number): number => {
    const fits = (k: number) => glowOn(under, k).every((c) => (max - luminance(c)) * up >= 0);
    if (fits(1)) return 1;
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const paint = (max: number) => makeTexture(spec.texture, { bg, inks: [ink(A), ink(B), ink(C)], limit: max, strength: spec.textureStrength, seed: spec.seed ?? 1 });
  let texture = paint(limit);
  const farOf = (t: typeof texture) => t.worst.reduce((x, c) => ((luminance(c) - luminance(x)) * up > 0 ? c : x), bg);
  // The flair glow lies over the texture: it gets what the texture left. Bottom first: the first gradient in the CSS lies on top.
  let glow = glowFor(farOf(texture), glowLimit);
  if (dark && spec.texture === 'stars' && spec.textureStrength > 0) {
    // Stars are dots, not a layer: they may be brighter than any surface, and the glow keeps its full share.
    const full = glowFor(bg, glowLimit * 0.75);
    const top = luminance(fromLch({ l: Math.min(0.365, cardL + 0.17), c: 0, h: 0 }));
    for (let l = 0.5; l > bgL + 0.05; l -= 0.01) {
      const bright = paint(luminance(fromLch({ l, c: 0, h: 0 })));
      if (glowOn(farOf(bright), full).some((c) => luminance(c) > top)) continue;
      if (luminance(farOf(bright)) > luminance(farOf(texture))) [texture, glow] = [bright, full];
      break;
    }
  }
  // Every ink of the texture, not only the brightest: a wash over another hue ends up a little different.
  const page: Rgb[] = texture.worst.flatMap((c) => [c, ...glowOn(c, glow)]);
  vars['--texture-image'] = texture.image;
  vars['--texture-size'] = texture.size;

  // Tints behind text: the header and a selected row may not pass the hover surface either.
  const bases = [card, tinted, raised];
  const sheets: [Rgb, number][] = [[washA, 0.28], [washB, 0.16], [washC, 0.12]];
  const tint = Math.min(...bases.map((b) => strongest(b, sheets, Math.max(limit * up, luminance(line) * up) * up, 1)));

  // ---- Status: hue fixed, lightness free -----------------------------------
  const statusWash = {
    waiting: fromLch({ l: dark ? 0.68 : 0.78, c: 0.16, h: STATUS_HUES.waiting }),
    error: fromLch({ l: dark ? 0.6 : 0.68, c: 0.2, h: STATUS_HUES.error }),
    running: fromLch({ l: dark ? 0.62 : 0.72, c: 0.16, h: STATUS_HUES.running }),
  };

  // ---- Scene: nothing to read lies on it directly, only on sheets like these ---
  const scene: SceneLook | null = spec.scene && dark
    ? { id: spec.scene, seed: spec.seed ?? 1, colors: { bg: toHex(bg), accent: spec.colors.accent, accent2: spec.colors.accent2, spark: spec.colors.spark }, cap: SCENE_CAP }
    : null;
  let headBase = toHex(card);
  if (scene) {
    // White at the limit: no pixel of any scene is brighter, whatever it shows and however excited it is.
    const top = Math.ceil(255 * SCENE_CAP);
    const brightest: Rgb = [top, top, top];
    /** The thinnest sheet of a colour (from `least`) that keeps the brightest scene, with what lies on the sheet, within the glow's limit. */
    const sheet = (name: string, base: Rgb, least: number, on: [Rgb, number][] = []): string => {
      let a = least;
      const shown = (): Rgb[] => { const c = over(brightest, base, a); return [c, ...on.map(([ink, x]) => over(c, ink, x))]; };
      while (a < 1 && shown().some((c) => luminance(c) > glowLimit)) a = Math.min(1, Math.round((a + 0.01) * 100) / 100);
      page.push(...shown());
      return (vars[`--scene-${name}`] = rgba(base, a));
    };
    vars['--scene-cap'] = toHex(brightest);
    const waits: [Rgb, number][] = [[statusWash.waiting, 0.2 * tint]];
    sheet('panel', card, SCENE_PANEL, waits);
    sheet('page', bg, SCENE_PANEL);
    sheet('row', raised, SCENE_PANEL, [...waits, [washA, 0.1 * tint]]);
    headBase = sheet('head', card, 0.5, sheets.map(([ink, x]) => [ink, x * tint]));
  }

  /** Overlay for hover and pressed states: soft enough for 7:1 text at the strongest use (0.2). */
  const overlay = fromLch({ l: dark ? 0.74 : 0.3, c: 0.012, h: given.text.h });
  const surfaces = [...under, ...page];

  // ---- Text ----------------------------------------------------------------
  // Pale yellow highlight behind search hits, weak enough to keep 7:1 text.
  const hit = fromLch({ l: dark ? 0.48 : 0.88, c: dark ? 0.1 : 0.17, h: 98 });
  const hardFrom = over(bg, statusWash.error, 0.2);
  const hardTo = over(bg, statusWash.error, 0.09);
  const mainOn = Backdrop.tinted(surfaces, [[overlay, 0.2], [washA, 0.2], [washB, 0.18], [statusWash.waiting, 0.1], [hit, 0.3]]).add(hardFrom, hardTo);
  const T: Lch = { ...given.text, c: Math.min(given.text.c, 0.05) };
  const main = (l = T.l): Rgb => readable({ ...T, l }, mainOn, MIN.main, dark);
  const text = main();
  const textL = toLch(text).l;
  const normalOn = Backdrop.tinted(surfaces, [[overlay, 0.15], [washA, 0.15], [statusWash.error, 0.12], [statusWash.waiting, 0.12]]);
  const text2 = readable({ ...T, l: textL - up * 0.2, c: Math.min(T.c + 0.012, 0.05) }, normalOn, MIN.normal, dark);
  const mutedOn = Backdrop.tinted(surfaces, [[overlay, 0.2], [statusWash.waiting, 0.1]]);
  const muted = readable({ ...T, l: textL - up * 0.36, c: Math.min(T.c + 0.012, 0.05) }, mutedOn, 3.3, dark);
  const middle = fromLch({ l: dark ? 0.46 : 0.72, c: 0.02, h: given.text.h });
  /** Edges of inputs and buttons. */
  const edgeOn = new Backdrop([...plain, ...page]);
  const edge = readable({ ...given.surface, l: step(0.12), c: Math.min(given.surface.c + 0.03, 0.06) }, edgeOn, MIN.muted, dark);

  set('bg-primary', bg);
  set('bg-secondary', card);
  set('bg-tertiary', raised);
  set('bg-hover', hover);
  set('bg-card-tinted', tinted);
  set('bg-card-purple', tinted2);
  set('text-primary', text);
  set('text-secondary', text2);
  set('text-muted', muted);
  set('border-color', line);
  set('line-control', edge);
  set('panel-line-control', edge);

  // ---- Accent as text, and lighter steps of it -------------------------------
  const washes: [Rgb, number][] = [[washA, 0.27], [washB, 0.27]];
  const accentOn = Backdrop.tinted(surfaces, washes);
  const strongOn = Backdrop.tinted(surfaces, [[washA, 0.3], [washB, 0.36]]);
  const asText = (c: Lch, more = 0, on = more ? strongOn : accentOn): Rgb => {
    const first = readable(c, on, MIN.normal, dark);
    return more ? fromLch({ ...c, l: clamp(toLch(first).l + up * more, 0.05, 0.98), c: c.c * (1 - more * 1.6) }) : first;
  };
  const inkA = asText(A);
  const inkA2 = asText(A, 0.04);
  const inkB = asText(B);
  const inkB2 = asText(B, 0.04);
  const inkC = asText(C);
  const inkC2 = asText(C, 0.04);

  // ---- Accent as a fill, with one text colour for all of them ----------------
  const darkText = fromLch({ l: 0.17, c: Math.min(A.c, 0.03), h: A.h });
  // Opposite hues meet in a grey: a gradient runs only part of the way round.
  const wished = kin(A, B, 80);
  const third = kin(wished, C, 80);
  const [lightText, onAccent] = pickFillText([A, wished, third], WHITE, darkText);
  const fillOn = new Backdrop([onAccent]);
  const fillStep = lightText ? -0.05 : 0.05;
  const asFill = (c: Lch) => readable(c, fillOn, MIN.normal, !lightText);
  // Gold next to green, or any yellow under white text, ends up olive or brown: then a shade of the first colour instead.
  const olive = (c: Rgb) => { const x = toLch(c); return x.c > 0.04 && x.h > (x.l < 0.57 ? 46 : 62) && x.h < 138 && x.l < (x.h > 98 ? 0.8 : x.h > 74 ? 0.76 : 0.66); };
  const clean = (from: Lch, to: Lch): Lch => {
    const [f, t] = [asFill(from), asFill(to)];
    // Two colours that lose half their strength on the way meet in grey.
    const pale = toLch(over(f, t, 0.5)).c < 0.55 * Math.min(toLch(f).c, toLch(t).c);
    const ends = pale || olive(t) || [0.35, 0.5, 0.65].some((x) => olive(over(f, t, x)));
    return ends && !olive(f) ? { ...from, l: from.l + (lightText ? -0.06 : 0.05), h: from.h > 45 && from.h < 110 ? from.h - 12 : from.h } : to;
  };
  const B2 = clean(A, wished);
  const C2 = clean(B2, B2 === wished ? third : kin(B2, C, 50));
  const fills = [A, B2, C2].map(asFill);
  settle(fills, [[0, 1], [1, 2]], onAccent, fillStep);
  const [fillA, fillB, fillC] = fills;
  const press = (c: Rgb): Rgb => { const x = toLch(c); return fromLch({ ...x, l: clamp(x.l + fillStep, 0, 1) }); };
  const pressed = [fillA, fillB].map(press);
  settle(pressed, [[0, 1]], onAccent, fillStep);
  const [fillA2, fillB2] = pressed;

  set('accent-blue', inkA);
  set('accent-blue-hover', fillA2);
  set('accent-blue-light', inkA2);
  set('accent-purple', inkB);
  set('accent-purple-hover', fillB2);
  set('accent-purple-light', inkB2);
  set('accent-indigo', inkB);
  set('accent-fill', fillA);
  set('accent-fill-hover', fillA2);
  set('on-accent', onAccent);
  vars['--gradient-primary'] = `linear-gradient(135deg, ${toHex(fillA)} 0%, ${toHex(fillB)} 100%)`;
  vars['--gradient-button'] = vars['--gradient-primary'];
  vars['--gradient-button-hover'] = `linear-gradient(135deg, ${toHex(fillA2)} 0%, ${toHex(fillB2)} 100%)`;
  vars['--gradient-progress'] = `linear-gradient(90deg, ${toHex(inkA)} 0%, ${toHex(inkB)} 100%)`;
  vars['--gradient-text'] = `linear-gradient(135deg, ${toHex(inkA2)} 0%, ${toHex(inkB2)} 100%)`;
  vars['--gradient-header'] = `linear-gradient(135deg, ${toHex(head)} 0%, ${toHex(head2)} 100%)`;
  vars['--focus-glow'] = `0 0 0 2px ${rgba(inkB, 0.45)}`;
  vars['--focus-glow-blue'] = `0 0 0 2px ${rgba(inkA, 0.45)}`;
  const accentLine = over(line, washA, 0.45);
  set('border-accent', accentLine);

  // ---- Status colours --------------------------------------------------------
  const { waiting: washW, error: washE, running: washR } = statusWash;
  /** Text on washes of its own colour, from normal to the palest step. */
  const steps = (h: number, c: number, l: number, own: Rgb, max: number, extra: [Rgb, number][] = []) => {
    const on = Backdrop.tinted(surfaces, [[own, max], ...extra]);
    return (more: number): Rgb => readable({ l: clamp(l + up * more, 0.12, 0.97), c: c * (1 - more * 2.2), h }, on, MIN.normal, dark);
  };
  const waiting = steps(STATUS_HUES.waiting, 0.16, dark ? 0.79 : 0.5, washW, 0.3);
  const error = steps(STATUS_HUES.error, 0.19, dark ? 0.7 : 0.5, washE, 0.32);
  const running = steps(STATUS_HUES.running, 0.17, dark ? 0.76 : 0.48, washR, 0.22);
  const W = [0, 0.04, 0.08, 0.13, 0.17].map(waiting);
  const E = [0, 0.04, 0.08, 0.13, 0.17].map(error);
  const R = [0, 0.04, 0.08, 0.13, 0.17].map(running);

  // Text on a solid status colour: one side for all of them, the opposite of the page text.
  const onStatus = dark ? fromLch({ l: 0.17, c: 0.01, h: given.bg.h }) : WHITE;
  const onStatusBack = new Backdrop([onStatus]);
  const solid = (h: number, c: number, l: number) => readable({ l, c, h }, onStatusBack, MIN.normal, dark);
  set('on-status', onStatus);
  set('on-waiting', onStatus);
  set('on-waiting-badge', onStatus);
  set('on-waiting-review', onStatus);
  set('accent-amber', W[0]);
  set('accent-red', E[0]);
  set('accent-green', R[0]);
  set('status-waiting', W[0]);
  setRgb('status-waiting', washW);
  set('status-waiting-bright', W[1]);
  setBoth('status-waiting-text', W[2]);
  set('status-waiting-soft', W[3]);
  set('status-waiting-pale', W[4]);
  set('status-waiting-deep', solid(STATUS_HUES.waiting, 0.15, dark ? 0.68 : 0.42));
  set('status-waiting-bg', over(card, washW, 0.13));
  set('status-error', E[0]);
  setRgb('status-error', washE);
  set('status-error-bright', E[1]);
  setBoth('status-error-text', E[2]);
  set('status-error-soft', E[3]);
  set('status-error-pale', E[4]);
  set('status-error-hover', solid(STATUS_HUES.error, 0.19, toLch(E[0]).l + up * 0.05));
  set('status-running', R[0]);
  setRgb('status-running', washR);
  set('status-running-bright', R[1]);
  set('status-running-text', R[2]);
  set('status-running-soft', R[3]);
  set('status-running-pale', R[4]);
  setRgb('status-done', washR);
  vars['--gradient-success'] = `linear-gradient(135deg, ${toHex(R[0])}, ${toHex(solid(STATUS_HUES.running, 0.17, toLch(R[0]).l + up * 0.04))})`;
  vars['--gradient-success-hover'] = vars['--gradient-success'];
  // Dots: 3:1 is enough, so amber may look amber on white too.
  const dotOn = new Backdrop([bg, card, tinted, head, head2]);
  const dot = (h: number, c: number, l: number) => readable({ l, c, h }, dotOn, MIN.muted, dark);
  set('dot-waiting', dot(STATUS_HUES.waiting, 0.17, dark ? 0.8 : 0.72));
  set('dot-error', dot(STATUS_HUES.error, 0.21, dark ? 0.65 : 0.6));
  set('dot-done', dot(STATUS_HUES.running, 0.18, dark ? 0.74 : 0.66));
  // Badges that ask for attention are bright amber with dark text, on a light page too.
  set('fill-waiting', fromLch({ l: 0.82, c: 0.16, h: STATUS_HUES.waiting }));
  set('on-fill-waiting', fromLch({ l: 0.2, c: 0.03, h: STATUS_HUES.waiting }));
  // The red button that is held down: its text has to be readable while the fill grows underneath.
  const holdFill = fromLch({ l: dark ? 0.46 : 0.74, c: 0.17, h: STATUS_HUES.error });
  const holdDeep = fromLch({ l: dark ? 0.4 : 0.8, c: 0.15, h: STATUS_HUES.error });
  const holdOn = Backdrop.tinted([...plain, hardFrom, hardTo], [[washE, 0.12]]).add(holdFill, holdDeep, over(holdFill, holdDeep, 0.5));
  set('herald-hold-fill', holdFill);
  set('status-error-deep', holdDeep);
  set('herald-hold-text', readable({ l: dark ? 0.97 : 0.2, c: 0.02, h: STATUS_HUES.error }, holdOn, MIN.normal, dark));

  // The inverted main button.
  set('invert-bg', fromLch({ ...T, l: dark ? 0.93 : 0.27 }));
  set('invert-bg-hover', fromLch({ ...T, l: dark ? 1 : 0.2 }));
  set('invert-text', onStatus);
  set('color-white', WHITE);

  // ---- Overlays, shadows -------------------------------------------------------
  setRgb('overlay', overlay);
  setRgb('gleam', WHITE);
  const shade = dark ? fromLch({ l: 0.04, c: 0.01, h: given.bg.h }) : fromLch({ l: 0.42, c: 0.025, h: given.text.h });
  set('shade', fromLch({ l: 0.05, c: 0.01, h: given.bg.h }));
  setRgb('shade', shade);
  setRgb('scrim', dark ? fromLch({ l: bgL * 0.4, c: 0.015, h: given.bg.h }) : fromLch({ l: 0.35, c: 0.025, h: given.text.h }));
  setRgb('muted', middle);
  setRgb('search-hit', hit);
  const heavy = dark ? 1 : 0.55;
  const drop = (y: number, blur: number, spread: number, a: number) => `0 ${y}px ${blur}px ${spread}px ${rgba(shade, Math.round(a * heavy * 100) / 100)}`;
  vars['--shadow'] = `${drop(4, 6, -1, 0.4)}, ${drop(2, 4, -2, 0.3)}`;
  vars['--shadow-lg'] = `${drop(14, 28, -6, 0.55)}, ${drop(4, 8, -4, 0.35)}`;

  // The icons in a phone's status bar follow the phone, not the app: on a light page they get a dark strip.
  vars['--status-strip'] = dark ? 'transparent' : toHex(fromLch({ l: 0.24, c: Math.min(given.text.c, 0.04), h: given.text.h }));

  // ---- Surface style -------------------------------------------------------------
  const style = spec.surfaceStyle;
  const strongLine = over(line, washA, 0.6);
  const cardLine = style === 'flat' ? card : style === 'outlined' ? strongLine : line;
  const cardFill = style === 'outlined' ? over(bg, card, 0.5) : style === 'inset' ? over(card, deep, 0.6) : card;
  const cardShadow = { flat: '', outlined: '', raised: `${drop(1, 2, 0, 0.45)}, ${drop(10, 22, -10, 0.8)}`, inset: `inset ${drop(2, 6, 0, 0.55)}` }[style];
  set('card-fill', cardFill);
  set('card-line', cardLine);
  vars['--card-shadow'] = cardShadow || 'none';
  // Rows in a server card. On a light page an amber wash over a tinted row turns grey: waiting rows stand on the plain surface.
  set('row-fill', dark ? raised : over(card, raised, 0.55));
  set('row-fill-waiting', dark ? raised : card);
  if (scene) vars['--row-fill'] = vars['--row-fill-waiting'] = vars['--scene-row'];
  if (style === 'outlined') set('border-color', over(line, washA, 0.28));

  // ---- Chat bubbles ----------------------------------------------------------------
  const agentBar = spec.bubbles === 'bar';
  const bubble = userBubble(spec, { dark, A, B, bg, card, washA });
  vars['--bubble-user-bg'] = bubble.from === bubble.to ? toHex(bubble.from) : `linear-gradient(135deg, ${toHex(bubble.from)} 0%, ${toHex(bubble.to)} 100%)`;
  vars['--bubble-user-border'] = spec.bubbles === 'outlined' ? `1px solid ${toHex(inkA)}` : 'none';
  set('bubble-user-text', bubble.text);
  setRgb('bubble-user', bubble.text);
  vars['--bubble-user-bar'] = agentBar ? `inset -3px 0 0 ${toHex(inkA)}` : 'none';
  const agentFill = spec.bubbles === 'outlined' ? over(bg, card, 0.35) : agentBar ? over(bg, card, 0.6) : card;
  set('bubble-agent-bg', agentFill);
  vars['--bubble-agent-border'] = `1px solid ${toHex(spec.bubbles === 'outlined' ? strongLine : agentBar || style === 'flat' ? agentFill : line)}`;
  vars['--bubble-agent-bar'] = agentBar ? `inset 3px 0 0 ${toHex(inkB)}` : 'none';

  // ---- Corners and fonts --------------------------------------------------------------
  const corner = CORNER[spec.corners];
  for (const [name, px] of Object.entries(RADII)) vars[`--radius-${name}`] = `${corner(px)}px`;
  vars['--radius-pill'] = spec.corners === 'sharp' ? '2px' : '999px';
  const bubbleRadius = agentBar ? { sharp: 0, soft: 4, round: 8 }[spec.corners] : { sharp: 1, soft: 13, round: 21 }[spec.corners];
  vars['--bubble-radius'] = `${bubbleRadius}px`;
  vars['--bubble-tail'] = `${Math.min(bubbleRadius, spec.corners === 'round' ? 7 : 4)}px`;
  const fonts = FONT_SETS[spec.font];
  vars['--font-ui'] = fonts.ui;
  vars['--font-heading'] = fonts.heading;
  for (const name of ['', '-plain', '-code', '-term', '-ui', '-badge', '-herald', '-panel']) vars[`--font-mono${name}`] = fonts.mono;

  // ---- Panels: Herald, review, setup, agents, overview ------------------------------------
  setBoth('panel-bg-deep', deep);
  setBoth('panel-bg', bg);
  setBoth('panel-card', card);
  set('panel-hover', raised);
  set('panel-border', line);
  setRgb('panel-border', line);
  set('panel-border-strong', edge);
  setRgb('panel-border-strong', line);
  set('panel-press', hover);
  set('panel-text-3', muted);
  setRgb('panel-text-3', middle);
  set('panel-text-2', text2);
  setRgb('panel-text-2', middle);
  set('panel-text-body', main(textL - up * 0.08));
  set('panel-text-soft', main(textL - up * 0.04));
  set('panel-text', text);
  set('panel-text-strong', main(textL + up * 0.02));
  set('panel-text-max', main(dark ? 1 : 0.05));
  set('panel-accent', fillA);
  setRgb('panel-accent', washA);
  set('panel-accent-hover', fillA2);
  set('panel-accent-ink', inkA);
  set('panel-on-accent', onAccent);
  setBoth('panel-accent-light', inkA);
  setBoth('panel-accent-text', inkA2);
  set('panel-accent-soft', asText(A, 0.08));
  set('panel-accent-pale', asText(A, 0.12));
  set('panel-accent-wash', over(card, washA, 0.1));
  set('panel-accent2', fillB);
  setRgb('panel-accent2', washB);
  setBoth('panel-accent2-light', inkB);
  setBoth('panel-accent2-text', inkB2);
  set('panel-accent3', fillB);
  setRgb('panel-accent3', washB);
  set('panel-accent3-hover', fillB2);
  setBoth('panel-spark', inkC);
  set('panel-spark-text', inkC2);

  // ---- Setup wizard -------------------------------------------------------------------------
  setBoth('setup-bg', deep);
  setBoth('setup-card-2', over(card, bg, 0.4));
  set('setup-hover', over(card, raised, 0.5));
  set('setup-code', inkB2);

  // ---- Herald: busy, speaking and listening each get a hue of their own ----------------------
  const busyHue = A;
  const listenHue = apart(B, [busyHue]);
  const speakHue = apart(C, [busyHue, listenHue]);
  set('herald-card-2', over(card, bg, 0.3));
  setRgb('herald-card-2', over(card, bg, 0.3));
  set('herald-hover', raised);
  set('herald-setup-card', over(bg, card, 0.5));
  setBoth('herald-mic', over(bg, washA, 0.25));
  set('herald-mic-live', over(bg, washC, 0.25));
  const state = (hue: Lch) => {
    const own = wash(hue);
    const on = Backdrop.tinted(surfaces, [[own, 0.4]]);
    return { own, step: (more: number) => readable({ ...hue, l: (dark ? 0.76 : 0.48) + up * more, c: hue.c * (1 - more * 2.4) }, on, MIN.normal, dark) };
  };
  const busy = state(busyHue);
  const speak = state(speakHue);
  const listen = state(listenHue);
  set('herald-mic-live-text', main(textL + up * 0.02));
  set('herald-heard-text', main(textL));
  setBoth('herald-busy', busy.step(0));
  setBoth('herald-busy-text', busy.step(0.06));
  setBoth('herald-speak', speak.step(0));
  setBoth('herald-speak-text', speak.step(0.05));
  set('herald-speak-soft', speak.step(0.1));
  // Used at 62% over the page: only the palest step is far enough away.
  setBoth('herald-speak-pale', main(dark ? 0.97 : 0.16));
  set('herald-speak-max', main(dark ? 0.98 : 0.12));
  set('herald-speak-deep', fromLch({ ...speakHue, l: 0.5 }));
  setRgb('herald-speak-deep', speak.own);
  set('herald-speak-mid', fromLch({ ...speakHue, l: dark ? 0.52 : 0.6 }));
  setRgb('herald-speak-from', speak.own);
  set('herald-listen', listen.step(0));
  setRgb('herald-listen', listen.own);
  setBoth('herald-listen-bright', listen.step(0.03));
  set('herald-listen-text', listen.step(0.06));
  set('herald-listen-soft', listen.step(0.11));
  set('herald-listen-pale', listen.step(0.15));
  setRgb('herald-listen-from', listen.own);
  setRgb('herald-listen-to', washA);
  const mic = [fillB, fillA];
  set('herald-mic-from', mic[0]);
  set('herald-mic-to', mic[1]);
  setRgb('herald-mic-glow', washB);
  setRgb('herald-listen-error', washW);
  set('herald-orb-listen', fromLch({ ...listenHue, l: 0.52 }));
  set('herald-orb-followup', fromLch({ ...listenHue, l: 0.47 }));
  set('herald-orb-speak', inkA);
  set('herald-orb-waiting', fromLch({ l: 0.76, c: 0.15, h: 62 }));
  setRgb('herald-hard-from', hardFrom);
  setRgb('herald-hard-to', hardTo);
  set('herald-hard-text', readable({ l: textL - up * 0.08, c: 0.03, h: STATUS_HUES.error }, new Backdrop([hardFrom, hardTo, ...surfaces]), MIN.normal, dark));

  // ---- Review ------------------------------------------------------------------------------------
  set('rv-tone-card', over(card, bg, 0.35));
  set('rv-tone-head', over(card, bg, 0.6));
  set('rv-tone-live', deep);
  set('rv-tone-toast', card);
  set('rv-tone-chip', raised);
  set('rv-tone-skeleton', raised);
  set('rv-tone-skeleton-light', hover);
  set('rv-tone-pill', over(card, washA, 0.25));
  set('rv-tone-chip-text', text2);
  set('rv-tone-range', text2);
  set('rv-tone-num', readable({ ...T, l: textL - up * 0.4 }, new Backdrop(under), MIN.muted, dark));
  set('rv-tone-hunk', text2);
  set('rv-tone-hunk-focus', inkA2);
  const numOn = Backdrop.tinted(under, [[washR, 0.1], [washE, 0.1]]);
  set('rv-tone-add-num', readable({ l: dark ? 0.56 : 0.58, c: 0.08, h: STATUS_HUES.running }, numOn, MIN.muted, dark));
  set('rv-tone-del-num', readable({ l: dark ? 0.56 : 0.58, c: 0.08, h: STATUS_HUES.error }, numOn, MIN.muted, dark));
  const both = over(card, washE, 0.22);
  set('rv-tone-orange', readable({ l: dark ? 0.8 : 0.48, c: 0.13, h: 55 }, Backdrop.tinted([...surfaces, over(raised, washE, 0.22), both], [[washW, 0.22], [washE, 0.22]]), MIN.normal, dark));

  // Code: seven hues around the theme's own, quiet, all equally strong.
  const syntaxOn = Backdrop.tinted([...under], [[washR, 0.36], [washE, 0.36]]);
  const token = (h: number, c = 0.11) => readable({ l: dark ? 0.8 : 0.46, c, h }, syntaxOn, MIN.normal, dark);
  const vivid = (c: Lch) => (c.c < GREY ? 0.03 : clamp(c.c, 0.08, 0.14));
  const syntax = {
    keyword: token(B.h, vivid(B)), title: token(A.h, vivid(A)), type: token(C.h, vivid(C)),
    string: token(145, 0.09), number: token(70, 0.1), attr: token(95, 0.09), tag: token(15, 0.1),
  };
  for (const [name, c] of Object.entries(syntax)) set(`rv-code-${name}`, c);
  set('code-text', text);
  set('code-bg', dark ? deep : over(bg, card, 0.5));
  set('code-keyword', syntax.keyword);
  set('code-title', syntax.title);
  set('code-constant', syntax.type);
  set('code-string', syntax.string);
  set('code-builtin', syntax.number);
  set('code-comment', text2);
  set('code-tag', syntax.tag);
  set('code-section', syntax.title);
  set('code-bullet', syntax.attr);
  set('code-add', R[3]);
  set('code-add-bg', over(bg, washR, 0.18));
  set('code-del', E[3]);
  set('code-del-bg', over(bg, washE, 0.2));

  terminal(spec, { dark, given, bg, bgL, washW, washE, washR, muted }, set, setBoth);

  // ---- Second sign for a status the accent could be taken for ----------------------------------
  const accents = [A, B].filter((c) => c.c >= GREY);
  const near = (Object.keys(STATUS_HUES) as StatusId[]).filter((s) => accents.some((c) => hueDistance(c.h, STATUS_HUES[s]) <= NEAR_DEGREES));
  // A ring around the dot and a thick edge on the button: shapes, so they also work without colour.
  const ring = (c: string) => `2px solid ${c}`;
  vars['--mark-waiting'] = near.includes('waiting') ? ring(vars['--dot-waiting']) : 'none';
  vars['--mark-error'] = near.includes('error') ? ring(vars['--dot-error']) : 'none';
  vars['--mark-running'] = near.includes('running') ? ring(vars['--dot-done']) : 'none';

  vars['--edge-error'] = near.includes('error') ? `6px solid ${vars['--accent-red']}` : `1px solid rgba(${vars['--status-error-rgb']}, 0.3)`;
  vars['--edge-running'] = near.includes('running') ? `6px solid ${vars['--accent-green']}` : `1px solid ${vars['--accent-green']}`;

  // "Yes, and always" may look neither like the red No nor like the green Yes, and "working" neither
  // like "waiting" nor like an error: the first colour that is far enough from them, at last a grey.
  const [amber, red, green] = [vars['--dot-waiting'], vars['--dot-error'], vars['--dot-done']].map(parseHex);
  const grey = (l: number) => fromLch({ l, c: 0, h: 0 });
  const quiet = grey(toLch(middle).l);
  const choices: [Rgb, Rgb][] = [[inkA, washA], [inkB, washB], [grey(toLch(text2).l), quiet], [grey(textL), quiet]];
  const unlike = (others: Rgb[]) => choices.find(([ink]) => others.every((o) => looksApart(ink, o) >= APART)) ?? choices[3];
  const [alwaysText, alwaysWash] = unlike([R[0], E[0], E[2], green, red]);
  set('always-text', alwaysText);
  vars['--always-bg'] = rgba(alwaysWash, 0.1);
  vars['--always-line'] = rgba(alwaysWash, 0.45);
  const [working, workingWash] = unlike([W[0], W[2], E[0], E[2], amber, red]);
  // The narrow "1" of Space Grotesk stands on a wide foot in equal-width digits and looks underlined.
  vars['--figures'] = spec.font === 'grotesk' ? 'normal' : 'tabular-nums';
  set('working', working);
  setRgb('working', workingWash);

  // ---- Flair --------------------------------------------------------------------------------------
  const palette: FlairPalette = {
    a: toHex(washA), aL: toHex(inkA), b: toHex(washB), bH: toHex(fillB), bL: toHex(inkB), c: toHex(washC),
    border: toHex(cardLine),
  };
  const options: FlairOptions = {
    wordmark: [toHex(inkA), toHex(inkC), toHex(inkB)], fill: [toHex(fillA), toHex(fillB), toHex(fillC)],
    waiting: { main: toHex(washW), second: toHex(fromLch({ l: dark ? 0.76 : 0.8, c: 0.14, h: 62 })), pale: toHex(fromLch({ l: 0.9, c: 0.1, h: 88 })), ring: vars['--dot-waiting'] },
    running: toHex(washR), working: toHex(workingWash), error: toHex(washE), gleam: channels(WHITE), shade: channels(shade),
    glow, tint, shine: dark ? 1 : 0.6, shadow: heavy, sheen: lightText ? 0.3 : 0.7,
    headerBase: headBase, card: cardShadow ? `${cardShadow}, ` : '',
    drift: spec.motion === 'still' ? 0 : spec.motion === 'pulse' ? 7 : 38, spin: spec.motion === 'still' ? 0 : 6,
  };
  const flair = {
    subtle: Object.fromEntries(flairTokens(palette, 'subtle', options)),
    full: Object.fromEntries(flairTokens(palette, 'full', options)),
  };
  return { id: spec.id, mode: spec.mode, motion: spec.motion, vars, flair, near, scene };
}

/**
 * A partner for `from` in a gradient. Far-apart hues meet in mud, so `to` comes
 * within 35 degrees when the two are more than `max` apart; a colour running
 * into a grey looks washed out, so there it is a shade of the same colour.
 */
function kin(from: Lch, to: Lch, max: number): Lch {
  if ((from.c < GREY) !== (to.c < GREY)) return { ...from, l: from.l - 0.09 };
  if (from.c < GREY || to.c < GREY || hueDistance(from.h, to.h) <= max) return to;
  const way = (to.h - from.h + 360) % 360 > 180 ? -1 : 1;
  return { ...to, h: (from.h + way * 35 + 360) % 360 };
}

/** White or dark text on the accent fills: whichever changes the given colours least. */
function pickFillText(colors: Lch[], light: Rgb, darkText: Rgb): [boolean, Rgb] {
  const cost = (on: Rgb, lighter: boolean) =>
    colors.reduce((sum, c, i) => sum + Math.abs(toLch(readable(c, new Backdrop([on]), MIN.normal, lighter)).l - c.l) * [3, 1, 0.5][i], 0);
  return cost(light, false) <= cost(darkText, true) + 0.12 ? [true, light] : [false, darkText];
}

/** Between two passing ends of a gradient the middle may still fail: move the ends until it does not. */
function settle(fills: Rgb[], pairs: [number, number][], on: Rgb, step: number): void {
  const y = luminance(on);
  const fails = (a: Rgb, b: Rgb) => [0, 0.2, 0.35, 0.5, 0.65, 0.8].some((t) => ratio(luminance(over(a, b, t)), y) < MIN.normal * 1.01);
  for (let i = 0; i < 30; i++) {
    const bad = pairs.filter(([a, b]) => fails(fills[a], fills[b]));
    if (!bad.length) return;
    for (const n of new Set(bad.flat())) {
      const c = toLch(fills[n]);
      fills[n] = fromLch({ ...c, l: clamp(c.l + step * 0.4, 0, 1) });
    }
  }
}

/** A hue at least 40 degrees from the others, and with enough colour to have one. */
function apart(c: Lch, others: Lch[]): Lch {
  let h = c.h;
  for (let i = 0; i < 6 && others.some((o) => hueDistance(o.h, h) < 40); i++) h = (h + 45) % 360;
  return { l: c.l, c: Math.max(c.c, 0.07), h };
}

/** The user's bubble: 7:1 text; its time stamp (85%), copy button and link chips (theme-custom.css) 4.5:1. */
function userBubble(spec: ThemeSpec, t: { dark: boolean; A: Lch; B: Lch; bg: Rgb; card: Rgb; washA: Rgb }): { from: Rgb; to: Rgb; text: Rgb } {
  const deepFill = t.dark || t.A.l < 0.62;
  const filled = spec.bubbles === 'filled';
  const lightText = filled ? deepFill : t.dark;
  const text: Rgb = lightText ? WHITE : fromLch({ l: 0.13, c: 0.02, h: t.A.h });
  const y = luminance(text);
  const good = (c: Rgb) => {
    const chip = over(c, text, 0.15);
    return ratio(y, luminance(c)) >= 7.1 && ratio(luminance(over(c, text, 0.85)), luminance(c)) >= 4.6
      && ratio(luminance(over(chip, text, 0.9)), luminance(chip)) >= 4.55 && ratio(y, luminance(over(c, text, 0.2))) >= 4.55;
  };
  const move = (c: Lch): Rgb => {
    let x = c;
    for (let i = 0; i < 40; i++) {
      const rgb = fromLch(x);
      if (good(rgb)) return rgb;
      x = { ...x, l: x.l + (lightText ? -0.015 : 0.015) };
    }
    return lightText ? [0, 0, 0] : WHITE;
  };
  if (!filled) {
    const soft = move(toLch(over(t.card, t.washA, spec.bubbles === 'bar' ? 0.16 : 0.1)));
    return { from: soft, to: soft, text };
  }
  // On a light page with a bright accent: a pastel bubble with dark text.
  const want = (c: Lch): Lch => (lightText ? { ...c, l: Math.min(c.l, 0.5) } : { ...c, l: Math.max(c.l, 0.86), c: Math.min(c.c, 0.11) });
  const partner = kin(t.A, t.B, 60);
  // As dark as white text needs it, yellow is olive and orange brown: a shade of the first colour then.
  const brown = (c: Lch) => lightText && c.c > 0.04 && c.h > 46 && c.h < 138;
  const ends = [move(want(t.A)), move(want(brown(partner) && !brown(t.A) ? { ...t.A, l: Math.min(t.A.l, 0.5) - 0.07 } : partner))];
  for (let i = 0; i < 12 && [0.25, 0.5, 0.75].some((m) => !good(over(ends[0], ends[1], m))); i++) {
    ends.forEach((c, n) => { const x = toLch(c); ends[n] = fromLch({ ...x, l: x.l + (lightText ? -0.02 : 0.02) }); });
  }
  return { from: ends[0], to: ends[1], text };
}

const ANSI: [number, number, number][] = [
  // hue, chroma, lightness: red, green, yellow, blue, magenta, cyan
  [25, 0.16, 0.7], [148, 0.15, 0.72], [85, 0.13, 0.76], [255, 0.13, 0.72], [325, 0.14, 0.72], [200, 0.1, 0.78],
];

/**
 * The terminal stays dark in every theme. What runs in it (Claude Code, editors,
 * git) prints many exact colours chosen for a dark window; on white they vanish.
 */
function terminal(
  spec: ThemeSpec,
  t: { dark: boolean; given: Record<keyof ThemeSpec['colors'], Lch>; bg: Rgb; bgL: number; washW: Rgb; washE: Rgb; washR: Rgb; muted: Rgb },
  set: (name: string, c: Rgb) => void,
  setBoth: (name: string, c: Rgb) => void,
): void {
  const tone = t.dark ? t.given.bg : t.given.text;
  const c = Math.min(tone.c, 0.04);
  const base = t.dark ? t.bgL * 0.8 : 0.2;
  const at = (up: number): Rgb => fromLch({ l: base + up, c, h: tone.h });
  const [bg, bar, btn, border, press] = [at(0), at(0.03), at(0.065), at(0.105), at(0.15)];
  const on = new Backdrop([bg, bar, btn, border, press]);
  const linkHue = t.given.accent;
  const linkWash = fromLch({ ...linkHue, l: 0.6 });
  const grey = (l: number, min: number, back = on) => readable({ l, c: 0.015, h: tone.h }, back, min, true);
  const text = grey(0.88, MIN.main);
  set('term-bg', bg);
  set('term-bar', bar);
  set('term-btn', btn);
  set('term-border', border);
  set('term-text-3', press);
  set('term-text-2', grey(0.72, MIN.normal));
  set('term-text', text);
  setBoth('term-link', linkWash);
  set('term-link', readable({ ...linkHue, l: 0.72 }, Backdrop.tinted([bg, bar, btn, border], [[linkWash, 0.2]]), MIN.normal, true));
  set('term-hint', t.muted);
  const stateOn = (own: Rgb) => Backdrop.tinted([bg, bar, btn, border], [[own, 0.22]]);
  set('term-waiting', readable({ l: 0.79, c: 0.16, h: STATUS_HUES.waiting }, stateOn(t.washW), MIN.normal, true));
  set('term-error', readable({ l: 0.7, c: 0.19, h: STATUS_HUES.error }, stateOn(t.washE), MIN.normal, true));
  set('term-running', readable({ l: 0.76, c: 0.17, h: STATUS_HUES.running }, stateOn(t.washR), MIN.normal, true));

  const page = new Backdrop([bg]);
  const ansi: Rgb[] = [];
  if (spec.terminal) {
    // Black and bright black only need 3:1.
    spec.terminal.forEach((hex, i) => { ansi[i] = readable(toLch(parseHex(hex)), page, i % 8 === 0 ? MIN.muted : MIN.normal, true); });
  } else {
    ansi[0] = grey(0.46, MIN.muted, page);
    ansi[8] = grey(0.58, MIN.muted, page);
    ansi[7] = grey(0.86, MIN.normal, page);
    ansi[15] = grey(0.97, MIN.normal, page);
    ANSI.forEach(([h, chroma, l], i) => {
      ansi[i + 1] = readable({ l, c: chroma, h }, page, MIN.normal, true);
      ansi[i + 9] = readable({ l: l + 0.09, c: chroma * 0.8, h }, page, MIN.normal, true);
    });
  }
  ansi.forEach((color, i) => set(`ansi-${i}`, color));
}
