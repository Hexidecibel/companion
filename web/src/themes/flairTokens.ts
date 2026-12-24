/**
 * The Aurora flair tokens (--flair-*) of one theme at one level (subtle = half,
 * full = 1). One function for all themes: scripts/gen-flair-tokens.mjs writes
 * flair-tokens.css for the classic six with it, compile.ts uses it for the rest.
 * No imports here, so the script can load this file by itself.
 */

export interface FlairPalette {
  a: string; aL: string; b: string; bH: string; bL: string; border: string; c: string;
}

/** What a compiled theme does differently. The defaults are the classic look. */
export interface FlairOptions {
  /** Text gradient of the wordmark, and the fill under button text. */
  wordmark: [string, string, string];
  fill: [string, string, string];
  waiting: { main: string; second: string; pale: string; ring: string };
  running: string;
  /** The "working" dot's glow; the accent when left out. */
  working?: string;
  error: string;
  /** Highlights and shadows as "r, g, b". */
  gleam: string;
  shade: string;
  /** Alpha multipliers: page glow, tints under text, gleams, shadows. */
  glow: number;
  tint: number;
  shine: number;
  shadow: number;
  sheen: number;
  headerBase: string;
  /** Extra shadow of a card (its surface style), before the glow. */
  card: string;
  /** Seconds of one drift and one turn of a border; 0 = still. */
  drift: number;
  spin: number;
}

const round = (x: number) => Math.round(x * 1000) / 1000;
function A(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${round(alpha)})`;
}

export function classicFlair(T: FlairPalette): FlairOptions {
  return {
    wordmark: [T.aL, T.c, T.bL], fill: [T.a, T.bH, T.c],
    waiting: { main: '#f59e0b', second: '#fb7185', pale: '#fde68a', ring: '#fcd34d' },
    running: '#22c55e', error: '#ef4444', gleam: '255, 255, 255', shade: '0, 0, 0',
    glow: 1, tint: 1, shine: 1, shadow: 1, sheen: 1, headerBase: 'var(--bg-secondary)', card: '', drift: 38, spin: 6,
  };
}

export function flairTokens(T: FlairPalette, level: 'subtle' | 'full', o: FlairOptions = classicFlair(T)): [string, string][] {
  const full = level === 'full';
  const k = full ? 1 : 0.5;
  const { a, aL, b, bH, c } = T;
  const { main: amber, second, pale } = o.waiting;
  const W = (alpha: number) => `rgba(${o.gleam}, ${round(alpha * o.shine)})`;
  const S = (alpha: number) => `rgba(${o.shade}, ${round(alpha * o.shadow)})`;
  const g = k * o.glow;
  const w = k * o.tint;
  const [w1, w2, w3] = o.wordmark;
  const t: [string, string][] = [];
  const put = (name: string, value: string) => t.push([`--flair-${name}`, value]);

  put('spark', c);
  put('bg-glow', `radial-gradient(48% 34% at 30% 22%, ${A(a, 0.42 * g)} 0%, transparent 72%), radial-gradient(44% 30% at 76% 36%, ${A(b, 0.34 * g)} 0%, transparent 72%), radial-gradient(52% 30% at 56% 80%, ${A(c, 0.24 * g)} 0%, transparent 74%)`);
  put('bg-drift', full ? `${o.drift}s` : '0s');
  put('header-bg', `linear-gradient(100deg, ${A(a, 0.22 * w)}, ${A(b, 0.14 * w)} 55%, ${A(c, 0.12 * w)}), ${o.headerBase}`);
  put('header-line', `linear-gradient(90deg, ${a}, ${b} 45%, ${c} 80%, transparent)`);
  put('wordmark-gradient', `linear-gradient(90deg, ${w1} 0%, ${w2} 30%, ${w3} 55%, ${w1} 80%, ${w2} 100%)`);
  put('wordmark-glow', `drop-shadow(0 0 14px ${A(b, 0.55 * k * o.shine)})`);
  put('accent-gradient', `linear-gradient(115deg, ${o.fill[0]} 0%, ${o.fill[1]} 42%, ${o.fill[2]} 100%)`);
  put('accent-size', '170% 100%');
  put('accent-shadow', `inset 0 1px 0 ${W(0.35 * k)}, inset 0 -1px 0 ${S(0.18)}, 0 8px 22px -8px ${A(a, 0.85 * k)}, 0 6px 26px -10px ${A(b, 0.8 * k)}`);
  put('accent-shadow-hover', `inset 0 1px 0 ${W(0.45 * k)}, inset 0 -1px 0 ${S(0.18)}, 0 10px 30px -8px ${A(b, k)}, 0 8px 34px -8px ${A(c, 0.75 * k)}`);
  put('sheen', String(round((full ? 0.9 : 0.4) * o.sheen)));
  put('edge-glow', `0 0 14px ${A(b, 0.8 * k)}`);
  put('card-border', `linear-gradient(140deg, ${A(aL, 0.65 * k)} 0%, ${A(b, 0.25 * k)} 35%, ${T.border} 60%, ${A(c, 0.5 * k)} 100%)`);
  put('card-wash', `linear-gradient(125deg, ${A(a, 0.1 * w)} 0%, transparent 45%, ${A(c, 0.06 * w)} 100%)`);
  put('card-highlight', `inset 0 1px 0 ${W(0.1 * k)}`);
  put('card-shadow', `${o.card}0 12px 26px -16px ${S(0.85)}, 0 0 22px -14px ${A(b, 0.9 * k)}`);
  put('active-stops', `${a}, ${c}, ${b}, ${aL}, ${a}`);
  put('selected-bg', `linear-gradient(100deg, ${A(a, 0.28 * w)}, ${A(b, 0.16 * w)} 55%, ${A(c, 0.1 * w)})`);
  put('waiting-stops', `${amber}, ${second}, ${pale}, ${A(amber, 0.35)}, ${amber}`);
  put('waiting-wash', `linear-gradient(100deg, ${A(amber, 0.2 * w)}, ${A(second, 0.08 * w)} 60%, transparent)`);
  put('halo-waiting', `0 0 26px -4px ${A(amber, 0.75 * k)}, 0 0 40px -10px ${A(second, 0.5 * k)}`);
  put('border-spin', full ? `${o.spin}s` : '0s');
  put('glow-waiting', `0 0 12px 2px ${A(amber, 0.85 * k)}`);
  put('ring-waiting', o.waiting.ring);
  put('glow-running', `0 0 10px 1px ${A(o.running, 0.7 * k)}`);
  // The app's "working" dot is the theme accent, not green.
  put('glow-working', `0 0 10px 1px ${A(o.working ?? a, 0.7 * k)}`);
  put('glow-error', `0 0 10px 1px ${A(o.error, 0.65 * k)}`);
  put('chip-glow', `0 0 14px -2px ${A(b, 0.7 * k)}`);
  put('focus-ring', `0 0 0 3px ${A(b, 0.2 * k + 0.08)}, 0 0 26px -2px ${A(a, 0.6 * k)}, 0 0 34px -6px ${A(c, 0.5 * k)}`);
  put('orb-halo', `radial-gradient(circle at 40% 40%, ${A(a, 0.6 * k)} 0%, ${A(b, 0.3 * k)} 34%, ${A(c, 0.1 * k)} 52%, transparent 66%)`);
  put('orb-plasma', `conic-gradient(${a}, ${c}, ${b}, ${aL}, ${c}, ${a})`);
  put('orb-blur', full ? '11px' : '8px');
  put('orb-core', `radial-gradient(circle at 34% 26%, rgba(${o.gleam}, 0.98) 0%, rgba(${o.gleam}, 0) 26%), radial-gradient(circle at 70% 78%, ${A(c, 0.9)} 0%, transparent 46%), radial-gradient(circle at 50% 50%, ${aL} 0%, ${a} 46%, ${bH} 100%)`);
  put('orb-shadow', `0 0 30px 3px ${A(b, 0.75 * k)}, 0 0 60px 6px ${A(a, 0.35 * k)}, inset 0 -4px 10px ${S(0.3)}`);
  put('orb-wave', c);
  return t;
}

/** The six themes with their own CSS. Keep in sync with variables.css (a = accent-blue, b = accent-purple, c = spark). */
export const CLASSIC_PALETTES: Record<string, FlairPalette> = {
  midnight: { a: '#3b82f6', aL: '#60a5fa', b: '#8b5cf6', bH: '#7c3aed', bL: '#a78bfa', border: '#334155', c: '#22d3ee' },
  ocean: { a: '#06b6d4', aL: '#22d3ee', b: '#0ea5e9', bH: '#0284c7', bL: '#38bdf8', border: '#1e3348', c: '#34d399' },
  forest: { a: '#10b981', aL: '#34d399', b: '#22c55e', bH: '#16a34a', bL: '#4ade80', border: '#1e3a2d', c: '#a3e635' },
  warm: { a: '#f59e0b', aL: '#fbbf24', b: '#f97316', bH: '#ea580c', bL: '#fb923c', border: '#342e24', c: '#f43f5e' },
  rose: { a: '#ec4899', aL: '#f472b6', b: '#d946ef', bH: '#c026d3', bL: '#e879f9', border: '#342238', c: '#8b9dff' },
  graphite: { a: '#64748b', aL: '#cbd5e1', b: '#8b97a8', bH: '#475569', bL: '#e2e8f0', border: '#2a2e36', c: '#7dd3fc' },
};

/** The text of flair-tokens.css. */
export function flairTokensCss(): string {
  let out = `/* GENERATED by web/scripts/gen-flair-tokens.mjs. Do not edit by hand.
   Aurora flair tokens per theme x level. No block for Off: every consumer
   falls back to the flat look when these are unset. */\n`;
  for (const [id, T] of Object.entries(CLASSIC_PALETTES)) {
    for (const level of ['subtle', 'full'] as const) {
      const sel = `:root${id === 'midnight' ? '' : `.theme-${id}`}[data-flair="${level}"]`;
      out += `\n${sel} {\n${flairTokens(T, level).map(([n, v]) => `  ${n}: ${v};`).join('\n')}\n}\n`;
    }
  }
  return out;
}
