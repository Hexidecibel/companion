/**
 * A theme is data, never CSS. Everything in a spec is a closed list, a number
 * or an #rrggbb colour, except name and description, which are only ever shown
 * as text. web/src/themes/compile.ts turns a spec into CSS variables. Rules: docs/themes.md.
 *
 * Two identical copies, because both sides check for themselves: web/src/themes/spec.ts
 * and daemon/src/theme/spec.ts (themeProtocolMirror.test.ts compares them).
 */

export const CORNERS = ['sharp', 'soft', 'round'] as const;
export const FONTS = ['system', 'mono', 'humanist', 'serif', 'grotesk', 'rounded'] as const;
export const TEXTURES = [
  'none',
  'aurora',
  'grid',
  'scanlines',
  'grain',
  'stars',
  'contours',
  'waves',
  'halftone',
] as const;
export const SCENES = ['blackhole', 'chrome', 'neonrain', 'borealis', 'deepsea', 'holo'] as const;
export const SURFACE_STYLES = ['flat', 'outlined', 'raised', 'inset'] as const;
export const BUBBLES = ['filled', 'outlined', 'bar'] as const;
export const MOTIONS = ['still', 'drift', 'pulse'] as const;
export const COLOR_KEYS = ['bg', 'surface', 'text', 'accent', 'accent2', 'spark'] as const;

export type Corners = (typeof CORNERS)[number];
export type FontId = (typeof FONTS)[number];
export type TextureId = (typeof TEXTURES)[number];
export type SceneId = (typeof SCENES)[number];
export type SurfaceStyle = (typeof SURFACE_STYLES)[number];
export type BubbleStyle = (typeof BUBBLES)[number];
export type Motion = (typeof MOTIONS)[number];
export type TextureStrength = 0 | 1 | 2 | 3;

export interface ThemeSpec {
  v: 1;
  /** Preset id, or 'c-<random>' for one the user made. */
  id: string;
  name: string;
  description: string;
  mode: 'dark' | 'light';
  colors: Record<(typeof COLOR_KEYS)[number], string>;
  corners: Corners;
  font: FontId;
  texture: TextureId;
  textureStrength: TextureStrength;
  /** Replaces the texture; until it runs (or cannot), the texture stands in. */
  scene?: SceneId;
  /** Varies texture and scene. 0 to 2^32 - 1. */
  seed?: number;
  surfaceStyle: SurfaceStyle;
  bubbles: BubbleStyle;
  motion: Motion;
  /** The 16 ANSI colours; derived when absent. */
  terminal?: string[];
}

export const MAX_NAME = 24;
export const MAX_DESCRIPTION = 40;
/** The ids of the six themes that live in CSS files: a spec may not take one. */
export const CLASSIC_IDS: readonly string[] = [
  'midnight',
  'ocean',
  'forest',
  'warm',
  'rose',
  'graphite',
];
/** Letters, digits and single dashes, so it is safe in a class name, a key or a file name. */
const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const HEX = /^#[0-9a-f]{6}$/;

export function isThemeId(id: unknown): id is string {
  return typeof id === 'string' && id.length <= 40 && ID.test(id) && !CLASSIC_IDS.includes(id);
}

/** An own data property only: nothing from a prototype, and no getters. */
function own(source: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(source, key)?.value;
}

function hex(value: unknown): string | null {
  if (typeof value !== 'string' || value.length !== 7) return null;
  const v = value.toLowerCase();
  return HEX.test(v) ? v : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  // Control and invisible characters out, also the letters that are drawn as nothing. The slice keeps huge input cheap; Array.from keeps an emoji whole.
  const clean = value
    .slice(0, max * 8)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\u2800\u3164\u115F\u1160\uFFA0]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(clean).slice(0, max).join('').trim();
}

/**
 * The only way in for anything that did not come from our own code: a clean
 * copy with exactly the known keys, or null. Never throws.
 */
export function validateSpec(input: unknown): ThemeSpec | null {
  try {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
    const get = (key: string) => own(input, key);
    const oneOf = <T extends string>(list: readonly T[], key: string): T | null => {
      const v = get(key);
      return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null;
    };
    const id = get('id');
    const name = text(get('name'), MAX_NAME);
    const description = text(get('description') ?? '', MAX_DESCRIPTION);
    const mode = oneOf(['dark', 'light'] as const, 'mode');
    const corners = oneOf(CORNERS, 'corners');
    const font = oneOf(FONTS, 'font');
    const texture = oneOf(TEXTURES, 'texture');
    const strength = get('textureStrength');
    const surfaceStyle = oneOf(SURFACE_STYLES, 'surfaceStyle');
    const bubbles = oneOf(BUBBLES, 'bubbles');
    const motion = oneOf(MOTIONS, 'motion');
    if (get('v') !== 1 || !isThemeId(id) || !name || description === null) return null;
    if (!mode || !corners || !font || !texture || !surfaceStyle || !bubbles || !motion) return null;
    if (strength !== 0 && strength !== 1 && strength !== 2 && strength !== 3) return null;

    const given = get('colors');
    if (typeof given !== 'object' || given === null) return null;
    const colors = {} as ThemeSpec['colors'];
    for (const key of COLOR_KEYS) {
      const c = hex(own(given, key));
      if (!c) return null;
      colors[key] = c;
    }

    const spec: ThemeSpec = {
      v: 1,
      id,
      name,
      description,
      mode,
      colors,
      corners,
      font,
      texture,
      textureStrength: strength,
      surfaceStyle,
      bubbles,
      motion,
    };
    // Optional parts: a wrong one is left out, the theme still works without it.
    const scene = oneOf(SCENES, 'scene');
    if (scene) spec.scene = scene;
    const seed = get('seed');
    if (typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff)
      spec.seed = seed;
    const terminal = get('terminal');
    if (Array.isArray(terminal) && terminal.length === 16) {
      const list = Array.from({ length: 16 }, (_, i) => hex(own(terminal, String(i))));
      if (list.every((c) => c !== null)) spec.terminal = list as string[];
    }
    return spec;
  } catch {
    return null; // a hostile Proxy
  }
}
