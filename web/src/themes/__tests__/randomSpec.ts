import { BUBBLES, COLOR_KEYS, CORNERS, FONTS, MOTIONS, SCENES, SURFACE_STYLES, TEXTURES, type ThemeSpec } from '../spec';

export function lcg(seed: number): () => number {
  let s = (seed % 2147483646) + 1;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}
/** Any valid spec, also silly ones: a dark theme with a white background and yellow text. */
export function randomSpec(rnd: () => number, i = 0): ThemeSpec {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  const extreme = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#808080', '#f59e0b'];
  const hex = () => (rnd() < 0.12 ? pick(extreme) : `#${Math.floor(rnd() * 0x1000000).toString(16).padStart(6, '0')}`);
  return {
    v: 1, id: `c-${i}`, name: 'x', description: '', mode: rnd() < 0.5 ? 'dark' : 'light',
    colors: Object.fromEntries(COLOR_KEYS.map((k) => [k, hex()])) as ThemeSpec['colors'],
    corners: pick(CORNERS), font: pick(FONTS), texture: pick(TEXTURES), textureStrength: pick([0, 1, 2, 3] as const),
    ...(rnd() < 0.3 ? { scene: pick(SCENES) } : {}), ...(rnd() < 0.8 ? { seed: Math.floor(rnd() * 1e9) } : {}),
    surfaceStyle: pick(SURFACE_STYLES), bubbles: pick(BUBBLES), motion: pick(MOTIONS),
    ...(rnd() < 0.2 ? { terminal: Array.from({ length: 16 }, hex) } : {}),
  };
}
