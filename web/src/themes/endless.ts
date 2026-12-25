/**
 * Endless themes: a seed becomes a ThemeSpec, always the same one, offline.
 *
 * themeFromSeed   one theme
 * EndlessFeed     a row that never ends and never feels like a repeat, with filters
 * themeLike       a neighbour of any theme ("More like this")
 *
 * Any change to this file, families.ts or the random generator changes what
 * existing seeds look like. That is allowed: a kept theme is saved as its full
 * spec, never as its seed.
 */
import { fromLch, hueDistance, parseHex, toHex, toLch, type Lch } from './color';
import { FAMILIES, WORD_HUES, type Family, type Plan, type Range, type Tone } from './families';
import { FONTS, type SceneId, type ThemeSpec } from './spec';
import { random } from './texture';

/**
 * Scenes Endless may use, in about one theme in eight, and the hues of the two
 * accents each looks good in (from, width). A scene mixes them as light, and
 * anything around olive turns to mud there, so gold is only for the fire of the
 * black hole and yellow-green for none.
 */
export const SCENE_HUES: Readonly<Record<SceneId, readonly [Range, Range]>> = {
  blackhole: [[-160, 240], [-160, 240]], borealis: [[140, 200], [140, 220]], chrome: [[185, 175], [185, 175]],
  deepsea: [[150, 170], [150, 190]], holo: [[175, 190], [175, 190]], neonrain: [[180, 190], [180, 190]],
};
export const ENDLESS_SCENES = Object.keys(SCENE_HUES) as readonly SceneId[];
/** Of the dark themes whose colours suit a scene; comes out at one in eight of all (a test counts). */
const SCENE_CHANCE = 0.265;

/** The scenes these colours suit. A grey second accent suits all. */
export function scenesFor(accent: Lch, second: Lch): SceneId[] {
  const within = (h: number, [from, width]: Range) => (((h - from) % 360) + 360) % 360 <= width;
  return ENDLESS_SCENES.filter((id) => within(accent.h, SCENE_HUES[id][0]) && (second.c < 0.035 || within(second.h, SCENE_HUES[id][1])));
}

export const FILTERS = ['dark', 'light', 'calm', 'loud', 'neon', 'retro', 'moving'] as const;
export type Filter = (typeof FILTERS)[number];
/** Filters that rule each other out: choosing one lets go of the other. */
export const OPPOSITES: Record<Filter, readonly Filter[]> = {
  dark: ['light'], light: ['dark', 'neon', 'moving'], calm: ['loud', 'neon'], loud: ['calm'], neon: ['light', 'calm', 'retro'], retro: ['neon'], moving: ['light'],
};

export interface EndlessTheme {
  spec: ThemeSpec;
  seed: number;
  family: string;
  tags: readonly Filter[];
}

type Rnd = () => number;
const between = (rnd: Rnd, [lo, hi]: Range) => lo + rnd() * (hi - lo);
const pick = <T>(rnd: Rnd, list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const turn = (h: number) => ((h % 360) + 360) % 360;
const hex = (c: Lch) => toHex(fromLch({ l: clamp(c.l, 0, 1), c: Math.max(0, c.c), h: turn(c.h) }));
const lch = (color: string) => toLch(parseHex(color));

const HUES: [number, string][] = [
  [12, 'rose'], [35, 'red'], [66, 'orange'], [94, 'gold'], [114, 'yellow'], [135, 'lime'], [165, 'green'], [186, 'teal'], [222, 'cyan'],
  [274, 'blue'], [316, 'violet'], [360, 'pink'],
];
/** A plain word for a colour, for the description. */
export function colorName(color: string): string {
  const { l, c, h } = lch(color);
  if (c < 0.035) return l > 0.9 ? 'white' : l < 0.2 ? 'black' : 'grey';
  return HUES.find(([to]) => h < to)![1];
}
const colorWords = (s: ThemeSpec['colors']) => [...new Set([colorName(s.accent), colorName(s.accent2)])].join(' and ');

function hueOf(rnd: Rnd, from: { turn?: Range; at?: Range } | undefined, accent: number): number {
  if (from?.at) return between(rnd, from.at);
  return accent + (from?.turn ? between(rnd, from.turn) : 0);
}

/** A name whose colour word is true. */
function nameFor(rnd: Rnd, { words, named }: Family, colors: ThemeSpec['colors']): string {
  const [a, page] = [lch(colors.accent), lch(colors.bg)];
  const hues = named === 'page' ? [page.h] : page.c > 0.02 ? [a.h, page.h] : [a.h];
  const fits = (word: string) => {
    const range = WORD_HUES[word];
    return !range || hues.some((h) => (range[0] <= range[1] ? h >= range[0] && h <= range[1] : h >= range[0] || h <= range[1]));
  };
  // For a neighbour of a theme from elsewhere, no first word may fit: then two of the others.
  const first = words[0].filter(fits);
  const one = pick(rnd, first.length ? first : words[1]);
  const two = pick(rnd, words[1]);
  return `${one} ${two === one ? words[1][(words[1].indexOf(two) + 1) % words[1].length] : two}`;
}

/** A solid bubble is a dark shade of the accent, and dark yellow is olive or brown: those get a line instead. */
function bubblesFor(rnd: Rnd, family: Family, accentHue: number): ThemeSpec['bubbles'] {
  const chosen = pick(rnd, family.bubbles);
  const h = turn(accentHue);
  if (chosen !== 'filled' || family.mode === 'light' || h < 55 || h > 140) return chosen;
  return family.bubbles.includes('outlined') ? 'outlined' : 'bar';
}

/** One draw; may still be refused by isGoodTheme. */
function draw(rnd: Rnd, seed: number, family: Family, sceneChance: number): ThemeSpec {
  const plan: Plan = pick(rnd, family.plans);
  const tone = (t: Tone, over: Partial<Tone> | undefined, h: number): Lch => ({ l: between(rnd, over?.l ?? t.l), c: between(rnd, over?.c ?? t.c), h });
  const accentHue = between(rnd, plan.hue);
  const accent = tone(family.accent, undefined, accentHue);
  const second = tone(family.second, plan.second, hueOf(rnd, plan.second, accentHue));
  const spark = tone(family.spark, plan.spark, hueOf(rnd, plan.spark, accentHue));
  const page = tone(family.page, undefined, hueOf(rnd, plan.page, accentHue));
  const card: Lch = { l: page.l + between(rnd, family.card.lift), c: page.c * family.card.share, h: page.h };
  const text = tone(family.text, undefined, page.h);
  const [texture, lo, hi] = pick(rnd, family.textures);
  const strength = Math.round(between(rnd, [lo, hi])) as ThemeSpec['textureStrength'];
  const colors = { bg: hex(page), surface: hex(card), text: hex(text), accent: hex(accent), accent2: hex(second), spark: hex(spark) };
  const spec: ThemeSpec = {
    v: 1, id: `e-${seed.toString(36)}`, name: nameFor(rnd, family, colors),
    description: `${family.label}, ${colorWords(colors)}`, mode: family.mode, colors,
    corners: pick(rnd, family.corners), font: pick(rnd, family.fonts), texture, textureStrength: strength,
    seed, surfaceStyle: pick(rnd, family.surfaces), bubbles: bubblesFor(rnd, family, accentHue), motion: pick(rnd, family.motions),
  };
  const suits = family.scenes === false || family.mode === 'light' ? [] : scenesFor(accent, second);
  if (rnd() < sceneChance && suits.length) spec.scene = pick(rnd, suits);
  return spec;
}

/**
 * Taste, as far as a rule can say it. Judges a theme by its colours; the
 * families already avoid most of this. Readability is the compiler's job.
 */
export function isGoodTheme(s: ThemeSpec): boolean {
  const [page, a, b, c] = [s.colors.bg, s.colors.accent, s.colors.accent2, s.colors.spark].map(lch);
  const dark = s.mode === 'dark';
  // Muddy: a half-hearted colour between orange and lime, too dark to glow and too weak to be earth.
  const muddy = (x: Lch) => x.c > 0.035 && x.h > 45 && x.h < 125 && (dark ? x.l < 0.62 && x.c < 0.13 : x.l > 0.5 && x.l < 0.68 && x.c < 0.1);
  if (muddy(a) || muddy(b)) return false;
  // Clash: red and green at full volume side by side, or on a page of the opposite colour.
  const isRed = (x: Lch) => x.c > 0.12 && (x.h < 45 || x.h > 355);
  const isGreen = (x: Lch) => x.c > 0.12 && x.h > 128 && x.h < 170;
  if ((isRed(a) && isGreen(b)) || (isGreen(a) && isRed(b))) return false;
  if (page.c > 0.045 && a.c > 0.15 && Math.abs(hueDistance(page.h, a.h) - 180) < 12) return false;
  // Dull: no colour anywhere, or an accent that sinks into the page.
  if (Math.max(a.c, b.c, c.c) < 0.05) return false;
  if (Math.abs(a.l - page.l) < (dark ? 0.42 : 0.3)) return false;
  return true;
}

/** Endless loops are impossible: after this many refusals the last draw is taken (a test says it never comes to that). */
const TRIES = 24;

function make(seed: number, among: readonly Family[], sceneChance = SCENE_CHANCE): EndlessTheme {
  const total = among.reduce((sum, f) => sum + f.weight, 0);
  let at = random(seed)() * total;
  const family = among.find((f) => (at -= f.weight) < 0) ?? among[among.length - 1];
  let spec!: ThemeSpec;
  for (let i = 0; i < TRIES; i++) {
    spec = draw(random((seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0), seed, family, sceneChance);
    if (isGoodTheme(spec)) break;
  }
  return { spec, seed, family: family.id, tags: tagsOf(spec, family.tags) };
}

/** The same seed (0 to 2^32 - 1) gives the same theme. */
export const themeFromSeed = (seed: number): ThemeSpec => make(seed >>> 0, FAMILIES).spec;
export const endlessTheme = (seed: number): EndlessTheme => make(seed >>> 0, FAMILIES);

export function tagsOf(s: ThemeSpec, given: readonly Filter[] = []): Filter[] {
  const vivid = Math.max(lch(s.colors.accent).c, lch(s.colors.accent2).c);
  const tags: Filter[] = [s.mode, ...given];
  const loud = vivid > 0.155 && (s.textureStrength === 3 || s.motion === 'pulse' || lch(s.colors.bg).l < 0.05 || vivid > 0.21);
  if (loud) tags.push('loud');
  else if (vivid < 0.155 && s.motion !== 'pulse' && s.texture !== 'scanlines') tags.push('calm');
  // A drifting glow is hardly motion: only a scene counts.
  if (s.scene && s.mode === 'dark') tags.push('moving');
  return tags;
}

/** 0 = the same to the eye. Colours weigh by how much of the screen they cover, shapes count too. */
export function difference(a: ThemeSpec, b: ThemeSpec): number {
  const gap = (x: string, y: string) => {
    const [p, q] = [lch(x), lch(y)];
    const [ph, qh] = [p.h, q.h].map((h) => (h * Math.PI) / 180);
    return Math.hypot(p.l - q.l, p.c * Math.cos(ph) - q.c * Math.cos(qh), p.c * Math.sin(ph) - q.c * Math.sin(qh));
  };
  const c = (k: keyof ThemeSpec['colors']) => gap(a.colors[k], b.colors[k]);
  const shape = (k: 'texture' | 'corners' | 'font' | 'bubbles' | 'surfaceStyle', w: number) => (a[k] === b[k] ? 0 : w);
  return 2 * c('bg') + c('accent') + 0.6 * c('accent2') + 0.2 * c('spark')
    + shape('texture', 0.07) + shape('corners', 0.03) + shape('font', 0.04) + shape('bubbles', 0.03) + shape('surfaceStyle', 0.02);
}
/** Closer than this feels like a repeat. */
export const TOO_ALIKE = 0.24;
/** How many of the last themes a new one is compared with. */
export const LOOK_BACK = 12;

/** Within so many cards the same idea does not come back, nor the same name. */
export const IDEA_BACK = 7;
const NAME_BACK = 60;

/** Which themes a set of filters lets through; null = no family could ever match. */
export function familiesFor(filters: readonly Filter[]): Family[] {
  return FAMILIES.filter((f) => filters.every((x) => (x === 'moving' ? f.mode === 'dark' && f.scenes !== false : x === 'dark' || x === 'light' ? f.mode === x : x === 'neon' || x === 'retro' ? f.tags.includes(x) : true)));
}

/** Hues this close are one colour when two themes are next to each other. */
const ONE_HUE = 32;
/**
 * The same idea to somebody who scrolls past: same time of day, same colour of
 * page and same colour of accent. Numbers for lightness and chroma say little
 * here: a navy and a teal page are "dark blue with orange" both.
 */
export function sameIdea(a: ThemeSpec, b: ThemeSpec): boolean {
  if (a.mode !== b.mode || (!!a.scene && !!b.scene && a.scene !== b.scene)) return false;
  const alike = (k: 'bg' | 'accent', grey: number, by: number) => {
    const [x, y] = [lch(a.colors[k]), lch(b.colors[k])];
    return x.c < grey || y.c < grey ? x.c < grey && y.c < grey : hueDistance(x.h, y.h) < by;
  };
  return alike('bg', 0.022, ONE_HUE * 1.4) && alike('accent', 0.035, ONE_HUE);
}
/** Neighbours in the row: not even one of the two colours may be the same. */
function neighbourly(a: ThemeSpec, b: ThemeSpec): boolean {
  if (a.mode !== b.mode) return hueDistance(lch(a.colors.accent).h, lch(b.colors.accent).h) >= 15;
  const [p, q, x, y] = [lch(a.colors.bg), lch(b.colors.bg), lch(a.colors.accent), lch(b.colors.accent)];
  const page = p.c < 0.022 || q.c < 0.022 ? (p.c < 0.022) !== (q.c < 0.022) || Math.abs(p.l - q.l) > 0.08 : hueDistance(p.h, q.h) >= ONE_HUE;
  return page && hueDistance(x.h, y.h) >= ONE_HUE;
}

export class EndlessFeed {
  private readonly items: EndlessTheme[] = [];
  private readonly among: Family[];
  private step = 0;

  constructor(readonly start: number, readonly filters: readonly Filter[] = []) {
    this.among = familiesFor(filters);
  }

  get length(): number {
    return this.items.length;
  }

  /** The n-th theme (made when first asked for, along with those before it). */
  get(n: number): EndlessTheme {
    while (this.items.length <= n) this.items.push(this.next());
    return this.items[n];
  }

  private next(): EndlessTheme {
    const recent = this.items.slice(-LOOK_BACK);
    let best: EndlessTheme | null = null;
    let bestGap = -1;
    // Usually one to three rounds. When a narrow filter leaves little room, the most different one wins.
    for (let i = 0; i < 120 || (!best && i < 5000); i++) {
      const one = make((this.start + Math.imul(this.step++, 0x9e3779b1)) >>> 0, this.among, this.filters.includes('moving') ? 1 : undefined);
      if (!this.filters.every((f) => one.tags.includes(f))) continue;
      const gap = recent.reduce((least, r) => Math.min(least, difference(r.spec, one.spec)), Infinity);
      // The same family only again after a while, as long as there are others to choose from.
      const near = Math.min(3, this.among.length - 1);
      const repeats = near > 0 && recent.slice(-near).some((r) => r.family === one.family);
      const sameScene = !!one.spec.scene && recent.slice(-3).some((r) => r.spec.scene === one.spec.scene);
      const again = recent.slice(-IDEA_BACK).some((r) => sameIdea(r.spec, one.spec));
      const flat = recent.slice(-2).some((r) => !neighbourly(r.spec, one.spec));
      const named = this.items.slice(-NAME_BACK).some((r) => r.spec.name === one.spec.name) || recent.some((r) => r.spec.name.split(' ').some((w) => one.spec.name.split(' ').includes(w)));
      if (gap >= TOO_ALIKE && !repeats && !sameScene && !again && !flat && !named) return one;
      const score = gap - (sameScene ? 1 : 0) - (again ? 0.5 : 0) - (flat ? 0.2 : 0) - (named ? 0.1 : 0);
      if (score > bestGap || !best) [best, bestGap] = [one, score];
      if (i > 90 && bestGap >= TOO_ALIKE) break;
    }
    return best!;
  }
}

/** The family a theme from elsewhere looks most like, for its name. */
function familyOf(s: ThemeSpec): Family {
  const [page, a] = [lch(s.colors.bg), lch(s.colors.accent)];
  const outside = (x: number, [lo, hi]: Range) => Math.max(0, lo - x, x - hi);
  const inside = (h: number, [lo, hi]: Range) => Math.min(...[-360, 0, 360].map((t) => outside(h + t, [lo, hi])));
  const far = (f: Family) => 3 * outside(page.l, f.page.l) + 6 * outside(page.c, f.page.c) + 2 * outside(a.c, f.accent.c) + outside(a.l, f.accent.l)
    + Math.min(...f.plans.map((p) => inside(a.h, p.hue) + (p.page?.at ? inside(page.h, p.page.at) : 0))) / 150
    + (f.textures.some(([t]) => t === s.texture) ? 0 : 0.15) + (f.fonts.includes(s.font) ? 0 : 0.1);
  return FAMILIES.filter((f) => f.mode === s.mode).reduce((best, f) => (far(f) < far(best) ? f : best));
}

/** A neighbour of any theme: same mood, clearly another one. `n` counts up for more of them. */
export function themeLike(base: ThemeSpec, n: number): ThemeSpec {
  let hash = 2166136261;
  for (const ch of JSON.stringify([base.colors, base.texture, base.font, base.corners, base.seed ?? 0])) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  const seed = (hash + Math.imul(n + 1, 0x9e3779b1)) >>> 0;
  let spec!: ThemeSpec;
  for (let i = 0; i < TRIES; i++) {
    const rnd = random((seed ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0);
    // The whole palette turns together, so the relations that make it work stay.
    const way = rnd() < 0.5 ? -1 : 1;
    const shift = way * between(rnd, [10, 34]);
    const move = (color: string, l: number, c: number, more = 0): string => {
      const x = lch(color);
      return hex({ l: x.l + between(rnd, [-l, l]), c: x.c * between(rnd, [1 - c, 1 + c]), h: x.h + shift + more });
    };
    const colors: ThemeSpec['colors'] = {
      bg: move(base.colors.bg, 0.012, 0.25), surface: base.colors.surface, text: move(base.colors.text, 0.01, 0.2),
      accent: move(base.colors.accent, 0.03, 0.12), accent2: move(base.colors.accent2, 0.04, 0.15, between(rnd, [-18, 18])), spark: move(base.colors.spark, 0.03, 0.15, between(rnd, [-15, 15])),
    };
    const lift = lch(base.colors.surface).l - lch(base.colors.bg).l;
    const page = lch(colors.bg);
    colors.surface = hex({ l: page.l + lift, c: lch(base.colors.surface).c, h: page.h });
    spec = { ...base, id: `e-${seed.toString(36)}`, name: '', seed, colors, description: `Like ${base.name}`.slice(0, 40) };
    // One or two parts of its shape change as well.
    const parts = [
      () => { spec.textureStrength = base.texture === 'none' ? 0 : (clamp(base.textureStrength + pick(rnd, [-1, 1]), 1, 3) as 1 | 2 | 3); },
      () => { spec.bubbles = pick(rnd, ['filled', 'outlined', 'bar'] as const); },
      () => { spec.corners = pick(rnd, base.corners === 'soft' ? (['sharp', 'round'] as const) : (['soft'] as const)); },
      () => { spec.surfaceStyle = pick(rnd, ['flat', 'outlined', 'raised'] as const); },
      () => { if (base.font !== 'mono') spec.font = pick(rnd, FONTS.filter((f) => f !== 'mono')); },
    ];
    pick(rnd, parts)();
    pick(rnd, parts)();
    const family = familyOf(base);
    spec.name = nameFor(rnd, family, colors);
    if (isGoodTheme(spec) && difference(base, spec) > 0.1 && spec.name !== base.name) break;
  }
  return spec;
}
