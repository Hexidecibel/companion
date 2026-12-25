/**
 * Changes to a theme that need no AI: free, instant and offline.
 *
 * mend       repairs what isGoodTheme refuses, keeping every hue
 * darker, calmer, wilder   one step each; null = no further that way
 * threeOf    what the AI sent becomes three themes that clearly differ
 * neighbours "More like this"
 */
import { fromLch, hueDistance, parseHex, toHex, toLch, type Lch } from './color';
import { colorName, difference, isGoodTheme, themeLike, TOO_ALIKE } from './endless';
import { keptId } from './kept';
import { validateSpec, type SceneId, type ThemeSpec } from './spec';

type Colors = ThemeSpec['colors'];
const lch = (c: string) => toLch(parseHex(c));
const hex = (c: Lch) => toHex(fromLch({ l: Math.min(1, Math.max(0, c.l)), c: Math.max(0, c.c), h: ((c.h % 360) + 360) % 360 }));
const change = (color: string, f: (c: Lch) => Partial<Lch>) => { const c = lch(color); return hex({ ...c, ...f(c) }); };
const named = (s: ThemeSpec): ThemeSpec => ({ ...s, id: keptId(s) });
const ACCENTS = ['accent', 'accent2', 'spark'] as const;

/** Someone who asks for black and white gets it: that is no lack of colour. */
const isGrey = (s: ThemeSpec) => ACCENTS.every((k) => lch(s.colors[k]).c < 0.05);

/** A page between day and night suits neither: it goes to the side it is nearer to, and the mode follows the page. */
function settle(s: ThemeSpec): ThemeSpec {
  const page = lch(s.colors.bg);
  const mode = page.l > 0.6 ? 'light' : page.l < 0.45 ? 'dark' : s.mode;
  const l = mode === 'dark' ? Math.min(page.l, 0.36) : Math.max(page.l, 0.86);
  if (mode === s.mode && l === page.l) return s;
  const t: ThemeSpec = { ...s, mode, colors: { ...s.colors, bg: hex({ ...page, l }), surface: change(s.colors.surface, () => ({ l: mode === 'dark' ? l + 0.055 : Math.min(1, l + 0.03) })) } };
  if (mode === 'light') delete t.scene;
  return t;
}

/** Lightness and strength move, hues stay: "moss" stays green, "copper" stays copper. */
export function mend(given: ThemeSpec): ThemeSpec {
  const s = settle(given);
  if (isGoodTheme(s)) return s === given ? s : named(s);
  const dark = s.mode === 'dark';
  const page = lch(s.colors.bg);
  const gap = dark ? 0.46 : 0.34;
  const lift = (color: string, far: number) => change(color, (c) => {
    const l = dark ? Math.max(c.l, page.l + far) : Math.min(c.l, page.l - far);
    // Between orange and lime a half-hearted colour is mud.
    if (c.c <= 0.035 || c.h <= 42 || c.h >= 128) return { l };
    return dark ? { l: Math.max(l, 0.7), c: Math.max(c.c, 0.135) } : { l: Math.min(l, 0.49), c: Math.max(c.c, 0.105) };
  });
  const colors: Colors = { ...s.colors, accent: lift(s.colors.accent, gap), accent2: lift(s.colors.accent2, 0.3) };
  let t = { ...s, colors };
  // Still refused: two full-strength opposites. One steps back, both stay what they are.
  if (!isGoodTheme(t) && !isGrey(t)) t = { ...t, colors: { ...colors, accent2: change(colors.accent2, (c) => ({ c: Math.min(c.c, 0.115) })), bg: change(colors.bg, (c) => ({ c: Math.min(c.c, 0.043) })) } };
  return named(t);
}

export function darker(s: ThemeSpec): ThemeSpec | null {
  const [page, card] = [lch(s.colors.bg), lch(s.colors.surface)];
  if (s.mode === 'light') {
    // The same theme after sunset: a light page cannot go halfway without becoming hard to read.
    const c = Math.min(0.06, Math.max(page.c * 1.4, 0.02));
    const up = (color: string) => change(color, (x) => ({ l: Math.max(x.l, 0.72), c: Math.min(x.c, 0.19) }));
    return named(mend({ ...s, mode: 'dark', colors: {
      bg: hex({ l: 0.2, c, h: page.h }), surface: hex({ l: 0.255, c, h: page.h }), text: hex({ l: 0.95, c: 0.015, h: page.h }),
      accent: up(s.colors.accent), accent2: up(s.colors.accent2), spark: up(s.colors.spark),
    } }));
  }
  if (page.l < 0.06) return null;
  const l = page.l < 0.09 ? 0.04 : page.l * 0.68;
  const dim = (color: string, by: number) => change(color, (x) => ({ l: Math.max(Math.min(x.l, 0.68), x.l - by) }));
  return named(mend({ ...s, colors: {
    ...s.colors, bg: hex({ ...page, l, c: page.c * 0.85 }), surface: hex({ ...card, l: l + Math.max(0.045, (card.l - page.l) * 0.9), c: card.c * 0.85 }),
    accent: dim(s.colors.accent, 0.03), accent2: dim(s.colors.accent2, 0.03),
  } }));
}

const QUIET_SCENES: readonly SceneId[] = ['borealis', 'deepsea'];

export function calmer(s: ThemeSpec): ThemeSpec | null {
  const strongest = Math.max(...ACCENTS.map((k) => lch(s.colors[k]).c));
  const muted = strongest < 0.085;
  const noScene = !s.scene || (!muted && QUIET_SCENES.includes(s.scene));
  if (muted && noScene && s.motion === 'still' && s.textureStrength <= 1) return null;
  const soft = (color: string) => change(color, (x) => ({ c: x.c > 0.06 ? Math.max(0.06, x.c * 0.72) : x.c }));
  const next: ThemeSpec = {
    ...s, motion: s.motion === 'pulse' ? 'drift' : 'still', textureStrength: Math.max(Math.min(1, s.textureStrength), s.textureStrength - 1) as ThemeSpec['textureStrength'],
    colors: { ...s.colors, bg: change(s.colors.bg, (x) => ({ c: x.c * 0.85 })), accent: soft(s.colors.accent), accent2: soft(s.colors.accent2), spark: soft(s.colors.spark) },
  };
  if (!noScene) delete next.scene;
  return named(mend(next));
}

/** The scene whose own light is nearest to the theme's accent. */
function sceneFor(s: ThemeSpec): SceneId {
  const { h } = lch(s.colors.accent);
  const homes: [SceneId, number][] = [['neonrain', 345], ['borealis', 155], ['deepsea', 205], ['chrome', 262], ['holo', 312], ['blackhole', 55]];
  return homes.reduce((a, b) => (hueDistance(b[1], h) < hueDistance(a[1], h) ? b : a))[0];
}

export function wilder(s: ThemeSpec): ThemeSpec | null {
  // A colour is strongest near the middle: very light ones have no room to glow.
  const best = s.mode === 'dark' ? 0.7 : 0.56;
  const strong = (color: string, turn = 0) => change(color, (x) => ({ l: x.l + (best - x.l) * 0.4, c: Math.min(0.27, Math.max(x.c * 1.35, 0.13)), h: x.h + turn }));
  // The second colour moves away from the first, never back towards it.
  const [a, b] = [lch(s.colors.accent), lch(s.colors.accent2)];
  const way = hueDistance(a.h, b.h + 25) >= hueDistance(a.h, b.h - 25) ? 25 : -25;
  const next: ThemeSpec = {
    ...s, texture: s.texture === 'none' ? 'waves' : s.texture, textureStrength: Math.min(3, s.textureStrength + 1) as ThemeSpec['textureStrength'],
    motion: s.motion === 'still' ? 'drift' : 'pulse',
    // Solid bubbles show more colour; a dark yellow or lime one would be olive.
    bubbles: s.mode === 'dark' && a.h > 55 && a.h < 140 ? s.bubbles : 'filled',
    colors: { ...s.colors, bg: change(s.colors.bg, (x) => ({ c: Math.min(0.09, Math.max(0.02, x.c * 1.5)) })), accent: strong(s.colors.accent), accent2: strong(s.colors.accent2, hueDistance(a.h, b.h) < 85 ? way : 0), spark: strong(s.colors.spark) },
  };
  const more = named(mend(next));
  // Mending may take back what was just added; that would go round for ever.
  const stronger = lch(more.colors.accent).c > a.c - 0.005 && lch(more.colors.accent2).c > b.c - 0.005;
  if (s.motion !== 'pulse' || s.textureStrength < 3 || (stronger && difference(s, more) > 0.03)) return more;
  // Colours, pattern and motion are at their loudest: only a living background is left.
  return s.scene || s.mode === 'light' ? null : named({ ...more, scene: sceneFor(s) });
}

/** Yellow and orange have to be dark to carry white text on a light page, and dark yellow is brown or olive. */
const browns = (color: string) => { const { c, h } = lch(color); return c > 0.035 && h > 48 && h < 138; };

/**
 * What goes wrong in light themes: a button in tan, honey or pale sage. Each
 * colour gets deep and clear in its own hue; honey becomes terracotta and olive
 * leaf green, because their own hue cannot be both. Grey stays grey.
 */
function freshen(s: ThemeSpec): ThemeSpec {
  if (s.mode !== 'light' || isGrey(s)) return s;
  const deep = (color: string) => change(color, (x) => (x.c < 0.035 ? {} : {
    l: Math.min(x.l, 0.53), c: Math.max(x.c, 0.125), h: !browns(color) ? x.h : x.h < 92 ? 36 : 148,
  }));
  return named({ ...s, colors: { ...s.colors, accent: deep(s.colors.accent), accent2: deep(s.colors.accent2) } });
}

/** Three cream pages with other corners are one idea, not three: the colours alone must differ too. */
const COLOURS_APART = 0.15;
const apart = (a: ThemeSpec, b: ThemeSpec): number => Math.min(difference(a, b) / TOO_ALIKE, difference(a, { ...a, colors: b.colors }) / COLOURS_APART);

/** Fills `out` up to three with offline neighbours of `from` that clearly differ from all that is there. */
function fill(out: ThemeSpec[], from: readonly ThemeSpec[], start: number, clean = false): number {
  let n = start;
  while (out.length < 3) {
    let best: ThemeSpec | null = null;
    let most = -1;
    for (let i = 0; i < 150 && most < 1; i++) {
      let one = themeLike(from[n % from.length], n);
      // Little room around this one: neighbours of its neighbours, further out each time.
      for (let far = 25; far <= i; far += 25) one = themeLike(one, n);
      if (clean) one = freshen(one);
      n++;
      const gap = Math.min(...out.map((o) => apart(o, one)));
      if (gap > most) [best, most] = [one, gap];
    }
    out.push(named(best!));
  }
  return n;
}

/**
 * A near-duplicate in another light: hues, name, font and corners were perhaps
 * asked for and stay, the page gets lighter or deeper. Null when that is not enough.
 */
function relight(s: ThemeSpec, out: readonly ThemeSpec[]): ThemeSpec | null {
  const [page, card] = [lch(s.colors.bg), lch(s.colors.surface)];
  const levels = s.mode === 'dark' ? [0.27, 0.12, 0.31, 0.08] : [0.905, 0.985, 0.88];
  for (const l of levels) {
    // A deeper light page shows its tint; a brighter dark one as well.
    const c = Math.min(0.075, page.c * (s.mode === 'dark' ? Math.max(1, l / Math.max(page.l, 0.12)) : l < 0.92 ? 2 : 1));
    const one = mend({
      ...s, bubbles: s.bubbles === 'filled' ? 'outlined' : 'filled', surfaceStyle: s.surfaceStyle === 'raised' ? 'outlined' : 'raised',
      colors: { ...s.colors, bg: hex({ ...page, l, c }), surface: hex({ ...card, l: s.mode === 'dark' ? l + 0.055 : Math.min(1, l + 0.05), c: Math.max(card.c, c * 0.6) }) },
    });
    if (out.every((o) => apart(o, one) >= 1)) return one;
  }
  return null;
}

const said = (s: ThemeSpec) => `Described, ${[...new Set([colorName(s.colors.accent), colorName(s.colors.accent2)])].join(' and ')}`;

/** Checked again here, mended, and never two alike. Empty when nothing in the answer was a theme. */
export function threeOf(answer: unknown): ThemeSpec[] {
  const out: ThemeSpec[] = [];
  for (const raw of Array.isArray(answer) ? answer.slice(0, 3) : []) {
    const valid = validateSpec(raw);
    if (!valid) continue;
    const s = mend(freshen(valid));
    const fits = out.every((o) => apart(o, s) >= 1) ? s : relight(s, out);
    if (fits) out.push(fits);
  }
  if (out.length) fill(out, [...out], 0, true);
  return out.map((s) => named({ ...s, description: said(s) }));
}

/** The theme itself and two neighbours; `n` counts up, so it never runs out. */
export function neighbours(base: ThemeSpec, n: number): { specs: ThemeSpec[]; n: number } {
  const specs = [base];
  const next = fill(specs, [base], n);
  return { specs, n: next };
}
