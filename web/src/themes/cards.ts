/**
 * The variables of a preview card: only what the little picture of the app uses
 * (a full theme has 400). Compiling is spread over idle moments, and results
 * are kept for the last few screens of cards.
 */
import type { CompiledTheme, FlairId } from './compile';
import { loadCompiler, themeVars } from './apply';
import type { ThemeSpec } from './spec';

export type CardStyle = Record<string, string>;

/** Every variable styles/theme-gallery.css reads inside .tc (a test compares the two). */
export const CARD_VARS = [
  '--bg-primary', '--texture-image', '--texture-size', '--flair-bg-glow', '--text-primary', '--text-secondary', '--font-ui', '--font-heading',
  '--gradient-header', '--flair-header-bg', '--flair-wordmark-gradient', '--gradient-text', '--border-color', '--card-fill', '--card-line',
  '--bubble-user-bg', '--bubble-user-border', '--bubble-user-text', '--bubble-user-bar', '--bubble-agent-bg', '--bubble-agent-border', '--bubble-agent-bar',
  '--bubble-radius', '--bubble-tail', '--radius-md', '--gradient-button', '--flair-accent-gradient', '--on-accent',
  '--dot-waiting', '--dot-done', '--scene-panel', '--scene-row',
] as const;

export function cardStyle(theme: CompiledTheme, flair: FlairId): CardStyle {
  const vars = themeVars(theme, flair);
  const out: CardStyle = {};
  for (const name of CARD_VARS) if (vars[name] !== undefined) out[name] = vars[name];
  return out;
}

/** A classic theme's variables, read from the page's own stylesheets: whatever they say is what the card shows. */
export function classicCardStyle(id: string, flair: FlairId): CardStyle {
  const own = id === 'midnight' ? '' : `.theme-${id}`;
  const levels = flair === 'off' ? [] : [`:root[data-flair=${flair}]`, `:root${own}[data-flair=${flair}]`];
  const wanted = [':root', `:root${own}`, ...levels];
  const all = new Map<string, [number, string]>();
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // another origin
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSStyleRule)) continue;
      const weight = Math.max(...rule.selectorText.replace(/["']/g, '').split(/,\s*/).map((s) => wanted.lastIndexOf(s)));
      if (weight < 0) continue;
      for (const name of Array.from(rule.style)) {
        if (name.startsWith('--') && (all.get(name)?.[0] ?? -1) <= weight) all.set(name, [weight, rule.style.getPropertyValue(name).trim()]);
      }
    }
  }
  const out: CardStyle = {};
  // A value may point at other variables: they come along, or they would be the page's.
  const take = (name: string) => {
    const value = all.get(name)?.[1];
    if (value === undefined || name in out) return;
    out[name] = value;
    for (const m of value.matchAll(/var\((--[\w-]+)/g)) take(m[1]);
  };
  CARD_VARS.forEach(take);
  return out;
}

const KEEP = 90;
const done = new Map<string, CardStyle>();
interface Job { key: string; spec: ThemeSpec; flair: FlairId; tell: Set<(s: CardStyle) => void> }
const queue = new Map<string, Job>();
let running = false;

const keyOf = (spec: ThemeSpec, flair: FlairId) => `${flair} ${JSON.stringify([spec.colors, spec.mode, spec.corners, spec.font, spec.texture, spec.textureStrength, spec.seed, spec.surfaceStyle, spec.bubbles, spec.scene])}`;

export function readyCard(spec: ThemeSpec, flair: FlairId): CardStyle | null {
  return done.get(keyOf(spec, flair)) ?? null;
}

/** Calls `tell` once with the style; the returned function takes the wish back (the card scrolled away). */
export function requestCard(spec: ThemeSpec, flair: FlairId, tell: (s: CardStyle) => void): () => void {
  const key = keyOf(spec, flair);
  const job = queue.get(key) ?? { key, spec, flair, tell: new Set() };
  job.tell.add(tell);
  queue.set(key, job);
  if (!running) {
    running = true;
    void work();
  }
  return () => {
    job.tell.delete(tell);
    if (!job.tell.size) queue.delete(key);
  };
}

/** A short pause that lets the page paint and scroll. */
const breathe = () => new Promise<void>((go) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => go(), { timeout: 120 });
  else setTimeout(go, 16);
});

async function work(): Promise<void> {
  try {
    const { compileTheme } = await loadCompiler();
    while (queue.size) {
      await breathe();
      const until = performance.now() + 4;
      do {
        const job = queue.values().next().value;
        if (!job) break;
        queue.delete(job.key);
        const style = cardStyle(compileTheme(job.spec), job.flair);
        done.set(job.key, style);
        if (done.size > KEEP) done.delete(done.keys().next().value!);
        job.tell.forEach((f) => f(style));
      } while (performance.now() < until);
    }
  } catch (err) {
    console.log('Theme cards could not be drawn:', err);
    queue.clear();
  } finally {
    running = false;
  }
}

/** For tests and measuring. */
export const cardCacheSize = (): number => done.size;
