/**
 * Which text can be on which background, read from the stylesheets themselves.
 * Every rule with a `color` gives pairs: with its own background, or with the
 * surfaces its part of the app stands on. A rule that only changes the
 * background (hover, active, selected) is paired with the colour of the rule it
 * modifies. docs/themes.md describes the result.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import postcss from 'postcss';
import { mix, okHue, parseColor, wcag, type Px } from './wcag';

const STYLES = join(process.cwd(), 'src/styles');
const TOKENS = ['variables.css', 'theme-tokens.css', 'flair-tokens.css'];
export const styleFiles = readdirSync(STYLES).filter((f) => f.endsWith('.css'));
export const readStyle = (f: string) => readFileSync(join(STYLES, f), 'utf8');

/** Names each token file defines. */
export function definedIn(file: string): Set<string> {
  const out = new Set<string>();
  postcss.parse(readStyle(file)).walkDecls(/^--/, (d) => { out.add(d.prop); });
  return out;
}

export interface Pair {
  where: string;
  /** Colour expression with var()s. */
  text: string;
  /** Background layers, top first; each a list of alternatives (gradient stops). */
  layers: string[][];
  ground: Ground;
  min: number;
}
export type Ground = 'page' | 'panel' | 'terminal' | 'bubble' | 'diff' | 'code';

/** Opaque surfaces each part of the app stands on. '@' names are computed in `grounds`. */
const GROUNDS: Record<Ground, string[]> = {
  page: ['--bg-primary', '--bg-secondary', '--bg-tertiary', '--bg-hover', '--bg-card-tinted', '--bg-card-purple', '--card-fill', '--bubble-agent-bg', '@header', '@page'],
  panel: ['--panel-bg-deep', '--panel-bg', '--panel-card', '--panel-hover', '--bg-secondary', '--bg-primary', '--setup-bg', '--setup-card-2', '--herald-card-2', '--herald-setup-card',
    '--rv-tone-card', '--rv-tone-head', '--rv-tone-live', '--status-waiting-bg', '@hard'],
  terminal: ['--term-bg', '--term-bar', '--term-btn', '--term-border'],
  bubble: ['@bubble'],
  diff: ['--panel-bg', '--panel-card', '--rv-tone-card'],
  code: ['--code-bg'],
};

const MAIN = /^--(text-primary|panel-text|panel-text-(strong|max|soft|body)|bubble-user-text|code-text)$/;
const MUTED = /^--(text-muted|panel-text-3|rv-tone-num|rv-tone-(add|del)-num|term-hint)$/;
const PANEL_FILES = /^(agents|herald|herald-setup|review|setup-wizard|mission)\.css$/;

function parts(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= value.length; i++) {
    if (value[i] === '(') depth++;
    else if (value[i] === ')') depth--;
    else if (i === value.length || (value[i] === ',' && depth === 0)) {
      out.push(value.slice(from, i).trim());
      from = i + 1;
    }
  }
  return out;
}
const COLOR = /rgba?\((?:[^()]|\([^()]*\))*\)|var\(--[\w-]+(?:, ?var\(--[\w-]+\))?\)|#[0-9a-f]{6}\b|\btransparent\b/gi;

/** Not on a surface we choose, or not text. Each with its reason. */
export const SKIP: [RegExp, string][] = [
  [/:disabled|--disabled|\.disabled/, 'disabled controls are outside the rules (WCAG 1.4.3)'],
  [/__dot|-dot\b|agents-dot|__ring|spinner|sidebar-worker-connector|__glint|__icon svg|hh-check__icon|-spin/, 'a shape, not text'],
  [/::selection|::before|::after|-icon-only/, 'generated decoration'],
  [/notif-event-badge/, 'its background is set in the component: see EXTRA'],
  [/error-boundary-btn$/, 'its background comes from a second class: see EXTRA'],
  [/devices-qr|qr-scanner/, 'camera picture and QR code'],
];

/** What theme-custom.css changes: selector without .theme-custom -> its colour and background. */
function overrides(): Map<string, { color?: string; bg?: string }> {
  const out = new Map<string, { color?: string; bg?: string }>();
  postcss.parse(readStyle('theme-custom.css')).walkRules((r) => {
    for (const s of r.selectors) {
      const set: { color?: string; bg?: string } = {};
      r.walkDecls((d) => {
        if (d.prop === 'color') set.color = d.value;
        if (/^background(-image)?$/.test(d.prop)) set.bg = d.value.replace(/\s+/g, ' ');
      });
      out.set(s.replace(/^\.theme-custom\s+/, ''), set);
    }
  });
  return out;
}

let cache: Pair[] | null = null;
export function cssPairs(): Pair[] {
  if (cache) return cache;
  const pairs: Pair[] = [];
  const custom = overrides();
  for (const file of styleFiles) {
    if (TOKENS.includes(file) || file === 'theme-fonts.css' || file === 'theme-custom.css') continue;
    const root = postcss.parse(readStyle(file));
    // --h-text, --rv-bg ...: names for one part of the app.
    const alias = new Map<string, string[]>();
    root.walkDecls(/^--/, (d) => { alias.set(d.prop, [...(alias.get(d.prop) ?? []), d.value]); });
    const expand = (v: string): string[] => {
      const m = /var\((--(?:h|rv|sw|chip|ref|pm|card-bg)[\w-]*)(?:, ?([^()]*(?:\([^()]*\))?))?\)/.exec(v);
      if (!m) return [v];
      const values = alias.get(m[1]) ?? (m[2] ? [m[2]] : []);
      return values.flatMap((x) => expand(v.slice(0, m.index) + x + v.slice(m.index + m[0].length)));
    };
    const base = new Map<string, string>();
    const rules: { sel: string; color?: string; bg?: string }[] = [];
    root.walkRules((r) => {
      if ((r.parent as { name?: string }).name?.endsWith('keyframes')) return;
      let color: string | undefined;
      let bg: string | undefined;
      let clip = false;
      r.walkDecls((d) => {
        if (d.prop === 'color') color = d.value;
        if (/^background(-color|-image)?$/.test(d.prop)) bg = d.value.replace(/\s+/g, ' ');
        if (/background-clip/.test(d.prop) && d.value === 'text') clip = true;
      });
      for (const s of r.selectors) {
        const sel = s.replace(/\s+/g, ' ');
        color = custom.get(sel)?.color ?? color;
        bg = custom.get(sel)?.bg ?? bg;
        if (clip && bg) {
          // Text painted with the background: its stops are the text colours.
          for (const m of bg.matchAll(COLOR)) if (m[0] !== 'transparent') rules.push({ sel, color: m[0] });
          continue;
        }
        if (color && !/^(inherit|transparent|currentcolor)$/i.test(color)) base.set(sel, color);
        if (color || bg) rules.push({ sel, color, bg });
      }
    });
    for (const { sel, color, bg } of rules) {
      let text = color;
      if (!text) {
        // .x:hover, .x.active, .x--on { background } : the text colour of .x
        let s = sel;
        while (!text) {
          const next = s.replace(/(:[\w-]+(\([^()]*\))?|\.(active|selected|open|checked|is-[\w-]+|expanded|flash|on)|--[\w-]+)$/, '');
          if (next === s) break;
          s = next;
          text = base.get(s);
        }
      }
      if (!text || /^(inherit|transparent|currentcolor)$/i.test(text) || SKIP.some(([re]) => re.test(sel))) continue;
      const ground: Ground = /msg-bubble-user/.test(sel) ? 'bubble'
        : /terminal|ssh-command/.test(sel) && !/ssh-command-hint|terminal-active|auto-confirm/.test(sel) ? 'terminal'
          : /\.rv-code/.test(sel) ? 'diff' : file === 'code.css' ? 'code' : PANEL_FILES.test(file) ? 'panel' : 'page';
      const layers = !bg || /^(none|transparent)$/.test(bg) ? [[]]
        : expand(bg).map((b) => (/^(right|center|0|url)/.test(b) ? [] : parts(b)));
      for (const t of expand(text)) {
        const name = /var\((--[\w-]+)/.exec(t)?.[1] ?? '';
        // A link chip inside a bubble is a button.
        const min = /link-pill/.test(sel) ? 4.5 : /-rgb\)/.test(t) ? 4.5 : MAIN.test(name) ? 7 : MUTED.test(name) ? 3 : 4.5;
        for (const l of layers) {
          pairs.push({
            where: `${file} ${sel}`, text: t, ground, min,
            layers: l.map((x) => x.match(COLOR) ?? []).filter((x) => x.length),
          });
        }
      }
    }
  }
  // The same pair from many rules is checked once.
  const seen = new Map<string, Pair>();
  for (const p of [...pairs, ...EXTRA]) {
    const key = JSON.stringify([p.text, p.layers, p.ground, p.min]);
    if (!seen.has(key)) seen.set(key, p);
  }
  cache = [...seen.values()];
  return cache;
}

/** Text that inherits its colour from further up, seen when reading the components and the pictures. */
const on = (where: string, text: string, layers: string[][], ground: Ground, min: number): Pair => ({ where, text: `var(${text})`, layers, ground, min });
const WASH = (name: string, a: number) => [`rgba(var(${name}), ${a})`];
export const EXTRA: Pair[] = [
  on('working: banner, chip', '--working', [WASH('--working-rgb', 0.2)], 'page', 4.5),
  on('working: a row in the list', '--working', [], 'page', 4.5),
  on('waiting on you: status line', '--status-waiting-text', [WASH('--status-waiting-rgb', 0.15)], 'page', 4.5),
  on('yes, and always', '--always-text', [['var(--always-bg)']], 'page', 4.5),
  on('yes, and always, pressed', '--always-text', [['var(--bg-hover)']], 'page', 4.5),
  on('search hit in a message', '--text-primary', [WASH('--search-hit-rgb', 0.3)], 'page', 7),
  on('dialog: primary button', '--panel-on-accent', [['var(--panel-accent)']], 'panel', 4.5),
  on('hold to confirm, before the fill', '--herald-hold-text', [WASH('--status-error-rgb', 0.12)], 'panel', 4.5),
  on('hold to confirm, filled', '--herald-hold-text', [['var(--status-error-deep)', 'var(--herald-hold-fill)']], 'panel', 4.5),
  on('history badge: needs input', '--on-status', [['var(--accent-amber)']], 'page', 4.5),
  on('history badge: accent', '--on-status', [['var(--accent-blue)']], 'page', 4.5),
  on('error page: reload', '--on-status', [['var(--accent-green)']], 'page', 4.5),
  on('flair button', '--on-accent', [['@accent-gradient']], 'page', 4.5),
  on('selected row', '--text-primary', [['@selected']], 'page', 7),
  on('selected row, second line', '--text-secondary', [['@selected']], 'page', 4.5),
  on('selected row, time', '--text-muted', [['@selected']], 'page', 3),
  on('waiting row', '--text-primary', [['@waiting-wash']], 'page', 7),
  on('waiting row, time', '--text-muted', [['@waiting-wash']], 'page', 3),
  on('flair header', '--text-primary', [['@header']], 'page', 7),
  on('flair header, second line', '--text-secondary', [['@header']], 'page', 4.5),
  on('flair card', '--text-primary', [['@card-wash']], 'page', 7),
  on('changed word, added', '--panel-text-body', [WASH('--status-running-rgb', 0.35), WASH('--status-running-rgb', 0.1)], 'diff', 4.5),
  on('changed word, removed', '--panel-text-body', [WASH('--status-error-rgb', 0.35), WASH('--status-error-rgb', 0.1)], 'diff', 4.5),
  ...['keyword', 'string', 'number', 'title', 'type', 'attr', 'tag'].flatMap((n) => [
    on(`code ${n} in an added word`, `--rv-code-${n}`, [WASH('--status-running-rgb', 0.35), WASH('--status-running-rgb', 0.1)], 'diff', 4.5),
    on(`code ${n} in a removed word`, `--rv-code-${n}`, [WASH('--status-error-rgb', 0.35), WASH('--status-error-rgb', 0.1)], 'diff', 4.5),
  ]),
  ...Array.from({ length: 16 }, (_, i) => ({ where: `terminal colour ${i}`, text: `var(--ansi-${i})`, layers: [['var(--term-bg)']], ground: 'terminal' as const, min: i % 8 ? 4.5 : 3 })),
  // Not text: edges of inputs and buttons, dots.
  ...['--line-control', '--panel-line-control'].map((n) => ({ where: `edge ${n}`, text: `var(${n})`, layers: [['var(--bg-primary)', 'var(--bg-secondary)', 'var(--bg-tertiary)', 'var(--panel-card)']], ground: 'page' as const, min: 3 })),
  ...['--dot-waiting', '--dot-error', '--dot-done'].map((n) => ({ where: `dot ${n}`, text: `var(${n})`, layers: [['var(--bg-primary)', 'var(--bg-secondary)']], ground: 'page' as const, min: 3 })),
];

/** Things next to each other that mean something different. */
const UNLIKE: [string, string[], number?][] = [
  ['--always-text', ['--accent-green', '--accent-red', '--status-error-text']],
  ['--accent-green', ['--accent-red', '--status-error-text']],
  ['--working', ['--accent-amber', '--status-waiting-text', '--dot-waiting', '--accent-red', '--dot-error']],
  ['--dot-waiting', ['--dot-error', '--dot-done']],
  // Both keep their hue in every theme; on a mid-grey page both become pale. An error is a square besides.
  ['--accent-amber', ['--accent-red'], 0.065],
  ['--dot-error', ['--dot-done']],
];
/** OKLab distance with lightness at half weight. For scale: amber and red text are about 0.1 apart, red and pink 0.07. */
export function distance(a: Px, b: Px): number {
  const [x, y] = [okHue(a), okHue(b)];
  const flat = Math.sqrt(Math.max(0, x.c ** 2 + y.c ** 2 - 2 * x.c * y.c * Math.cos(((x.h - y.h) * Math.PI) / 180)));
  return Math.sqrt(flat ** 2 + ((x.l - y.l) / 2) ** 2);
}
export function lookalikes(vars: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [a, others, min = 0.08] of UNLIKE) {
    for (const b of others) {
      const d = distance(parseColor(vars[a])!, parseColor(vars[b])!);
      if (d < min) out.push(`${a} ${vars[a]} looks like ${b} ${vars[b]} (${d.toFixed(3)})`);
    }
  }
  return out;
}

/** All colours in a CSS gradient or list. */
const colorsOf = (css: string): Px[] => (css.match(/rgba?\([\d., ]+\)|#[0-9a-f]{6}\b/gi) ?? []).map((c) => parseColor(c)!);

/** Between two stops the browser paints everything in between. */
function withMiddle(stops: Px[]): Px[] {
  const out = [...stops];
  for (let i = 0; i + 1 < stops.length; i++) {
    const [a, b] = [stops[i], stops[i + 1]];
    if (a[3] !== 1 || b[3] !== 1) continue;
    for (const t of [0.25, 0.5, 0.75]) out.push([0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * t)).concat(1) as Px);
  }
  return out;
}

/** The darkest and lightest pixel a texture value can paint: every colour in it, stacked on the page. */
export function texturePixels(image: string, bg: Px): Px[] {
  if (image === 'none') return [bg];
  if (!image.startsWith('url(')) {
    // Gradients: one layer per top-level part; all of them may meet.
    let worst = bg;
    for (const layer of parts(image).reverse()) {
      const stops = colorsOf(layer);
      const strongest = stops.reduce((x, c) => (c[3] > x[3] ? c : x), stops[0]);
      worst = mix(strongest, worst);
    }
    return [bg, worst];
  }
  // One tile: shapes have a colour and an opacity, and never overlap (checked on the painted picture by e2e/theme-shots/texture-check.mjs).
  const svg = decodeURIComponent(image.slice(5, -2));
  const out = [bg];
  const groups = [...svg.matchAll(/<(?:path|g|rect)[^>]*>/g)].map((m) => m[0]);
  const noise = /<feColorMatrix values='0 0 0 0 ([\d.]+) 0 0 0 0 ([\d.]+) 0 0 0 0 ([\d.]+)/.exec(svg);
  const attr = (tag: string, name: string) => new RegExp(` ${name}='([^']+)'`).exec(tag)?.[1];
  const outer = groups.find((g) => g.startsWith('<g')) ?? '';
  for (const g of groups) {
    const opacity = Number(attr(g, 'opacity') ?? attr(outer, 'opacity') ?? 1);
    const stroke = attr(g, 'stroke') ?? attr(outer, 'stroke');
    const ink = noise ? [+noise[1] * 255, +noise[2] * 255, +noise[3] * 255] : stroke?.startsWith('#') ? parseColor(stroke)!.slice(0, 3) : null;
    if (ink) out.push(mix([ink[0], ink[1], ink[2], opacity], bg));
  }
  if (out.length === 1) throw new Error('no colour found in the texture');
  return out;
}

const spots = new Map<string, number[][]>();
/** The page glow as painted: every light in its own place, sampled all over the page (percentages, so for any window). */
export function glowPixels(css: string, under: Px): Px[] {
  const lights = [...css.matchAll(/radial-gradient\((\d+)% (\d+)% at (\d+)% (\d+)%, (rgba\([^)]*\)) 0%, transparent (\d+)%\)/g)];
  if (lights.length !== (css.match(/radial-gradient/g) ?? []).length || !lights.length) throw new Error(`glow not understood: ${css}`);
  const shape = lights.map((m) => [+m[1], +m[2], +m[3], +m[4], +m[6]]);
  const key = JSON.stringify(shape);
  let list = spots.get(key);
  if (!list) {
    list = [];
    for (let y = -10; y <= 110; y += 2) {
      for (let x = -10; x <= 110; x += 2) {
        const p = shape.map(([rx, ry, cx, cy, end]) => Math.max(0, 1 - Math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2) / (end / 100)));
        // Spots where another one has more of every light cannot be worse.
        if (!list.some((q) => q.every((v, i) => v >= p[i]))) list = [...list.filter((q) => !p.every((v, i) => v >= q[i])), p];
      }
    }
    spots.set(key, list);
  }
  const inks = lights.map((m) => parseColor(m[5])!);
  // The first gradient lies on top.
  return list.map((p) => inks.reduceRight<Px>((u, c, i) => mix([c[0], c[1], c[2], c[3] * p[i]], u), under));
}

const NUMBER = /^var\((--[\w-]+)\)$/;
/** Checks all pairs for one set of variables; returns the failures. */
export function failures(vars: Record<string, string>, pairs = cssPairs(), slack = 0): string[] {
  const value = (expr: string): Px[] => {
    const plain = NUMBER.exec(expr);
    let v = plain ? vars[plain[1]] : expr.replace(/var\((--[\w-]+)(?:, ?[^()]*)?\)/g, (_, n) => vars[n] ?? '?');
    if (v === undefined) {
      const fallback = /^var\(--[\w-]+, ?(.*)\)$/.exec(expr)?.[1];
      if (!fallback) return [];
      v = vars[/--[\w-]+/.exec(fallback)![0]];
    }
    const one = parseColor(v);
    return one ? [one] : withMiddle(colorsOf(v));
  };
  const bg = parseColor(vars['--bg-primary'])!;
  const flair = (name: string) => vars[`--flair-${name}`];
  const special = new Map<string, Px[]>();
  // A scene may show its brightest white anywhere: text stands on one of the sheets over it.
  const cap = vars['--scene-cap'] && parseColor(vars['--scene-cap'])!;
  const sheets = (names = ['panel', 'page', 'row', 'head']): Px[] => (cap ? names.map((n) => mix(parseColor(vars[`--scene-${n}`])!, cap)) : []);
  special.set('@header', [...colorsOf(vars['--gradient-header']), ...(flair('header-bg') ? colorsOf(flair('header-bg')).slice(0, 3).flatMap((c) => [parseColor(vars['--bg-secondary'])!, ...sheets(['head'])].map((b) => mix(c, b))) : [])]);
  let page = texturePixels(vars['--texture-image'], bg);
  if (flair('bg-glow')) page = [...page, ...page.flatMap((p) => glowPixels(flair('bg-glow'), p))];
  page = [...page, ...sheets()];
  special.set('@page', page);
  special.set('@hard', [parseColor(`rgb(${vars['--herald-hard-from-rgb']})`)!, parseColor(`rgb(${vars['--herald-hard-to-rgb']})`)!]);
  special.set('@bubble', withMiddle(colorsOf(vars['--bubble-user-bg'])));
  special.set('@accent-gradient', flair('accent-gradient') ? withMiddle(colorsOf(flair('accent-gradient'))) : withMiddle(colorsOf(vars['--gradient-button'])));
  special.set('@selected', flair('selected-bg') ? colorsOf(flair('selected-bg')).map((c) => mix(c, parseColor(vars['--bg-card-tinted'])!)) : [parseColor(vars['--bg-card-tinted'])!]);
  special.set('@waiting-wash', flair('waiting-wash') ? colorsOf(flair('waiting-wash')).flatMap((c) => [...['--bg-tertiary', '--bg-secondary'].map((n) => parseColor(vars[n])!), ...sheets(['panel', 'row'])].map((b) => mix(c, b))) : [parseColor(vars['--bg-tertiary'])!]);
  special.set('@card-wash', flair('card-wash') ? colorsOf(flair('card-wash')).map((c) => mix(c, parseColor(vars['--bg-tertiary'])!)) : [parseColor(vars['--bg-tertiary'])!]);

  const ground = new Map<Ground, Px[]>();
  for (const [g, names] of Object.entries(GROUNDS)) ground.set(g as Ground, names.flatMap((n) => special.get(n) ?? value(`var(${n})`)));

  const out: string[] = [];
  for (const p of pairs) {
    let backs = ground.get(p.ground)!;
    for (const layer of [...p.layers].reverse()) {
      const ready = layer.some((c) => special.has(c) || colorsOf(vars[NUMBER.exec(c)?.[1] ?? ''] ?? '').length > 1);
      const stops = layer.flatMap((c) => special.get(c) ?? value(c));
      const colors = ready ? stops : withMiddle(stops);
      backs = colors.every((c) => c[3] === 1) ? colors : colors.flatMap((c) => backs.map((b) => mix(c, b)));
    }
    let worst = Infinity;
    let at = '';
    for (const t of value(p.text)) {
      for (const b of backs) {
        const c = wcag(t[3] < 1 ? mix(t, b) : t, b);
        if (c < worst) { worst = c; at = b.slice(0, 3).map(Math.round).join(','); }
      }
    }
    if (worst < p.min - slack) out.push(`${worst.toFixed(2)} < ${p.min}  ${p.text} on ${JSON.stringify(p.layers)} (${p.ground} ${at})  ${p.where}`);
  }
  return [...out, ...lookalikes(vars)];
}
