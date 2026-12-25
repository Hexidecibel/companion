import type { SceneShader } from './look';

/**
 * Liquid Chrome: a slow swell of molten metal. Folding a plane with sines four
 * times gives a surface that flows but never breaks into noise; its slope picks
 * what it mirrors: a dark studio with two long lamps and the theme's colours.
 */
const shader: SceneShader = {
  still: 14,
  code: `
float melt(vec2 p) {
  float t = uTime * .11;
  float a = 1.;
  float h = 0.;
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    p += vec2(sin(p.y * 1.25 + t + k * 1.7 + uSeed.x * 6.3), cos(p.x * 1.4 - t * .8 + k * 2.3 + uSeed.y * 6.3)) * .5;
    h += a * sin(p.x * 1.1 + p.y * .7 + t * .6 + k);
    a *= .62;
    p = p * 1.22 + .4;
  }
  return h;
}
// What stands around the metal.
// One dark studio, seen from floor to ceiling: only its height decides light or
// dark. (Lamps that overlap look like coloured glass, not like metal.)
vec3 studio(vec3 r) {
  float y = r.y + r.x * .35;
  float l = .006 + .15 * smoothstep(-1.1, -.12, y) * smoothstep(-.02, -.07, y);
  l += 2.6 * smoothstep(.10, .17, y) * exp(-max(y - .17, 0.) * 8.5);
  l += 1.1 * smoothstep(.60, .66, y) * exp(-max(y - .66, 0.) * 9.);
  l += .5 * smoothstep(-.62, -.70, y) * exp(-max(-.70 - y, 0.) * 6.);
  // The colours stand left and right, so they slide over the bends.
  vec3 tint = mix(mix(glow(uB), glow(uA), smoothstep(-.7, .1, r.x)), glow(uC), smoothstep(.15, .8, r.x));
  tint /= max(max(tint.r, tint.g), max(tint.b, .001));
  return l * mix(tint, vec3(1), clamp(.12 + l * .58, 0., 1.)) + uBg * .3;
}
vec3 scene(vec2 frag) {
  vec2 p = (frag - .5 * uRes) / min(uRes.x, uRes.y);
  p = rot(-.5 + uSeed.z * .5) * p * 2.9 + uSeed.zw * 20.;
  float e = .035; // wide on purpose: folds finer than a few pixels would sparkle
  float h = melt(p);
  vec2 a = vec2(melt(p + vec2(e, 0)), melt(p + vec2(0, e))), b = vec2(melt(p - vec2(e, 0)), melt(p - vec2(0, e)));
  vec2 g = (a - b) / (2. * e);
  // Where the metal bends so sharply that the whole studio passes within a pixel: a dark crease, not a jagged line.
  float crease = smoothstep(7., 20., length(a + b - 2. * h) / (e * e));
  g /= sqrt(1. + .05 * dot(g, g));
  vec3 n = normalize(vec3(-g * .42, 1.));
  vec3 r = vec3(2. * n.z * n.xy, 2. * n.z * n.z - 1.);
  vec3 c = studio(r);
  // Valleys lie in the shade.
  c *= .22 + .9 * smoothstep(-1.5, 1.1, h);
  // A fine glint along the crests.
  c += vec3(.9, .95, 1.) * pow(max(dot(n, normalize(vec3(-.35, .5, .8))), 0.), 90.) * .9;
  return mix(c, uBg * .35 + glow(uA) * .012, crease);
}`,
};
export default shader;
