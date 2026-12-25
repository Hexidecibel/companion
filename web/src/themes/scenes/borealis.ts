import type { SceneShader } from './look';

/**
 * Borealis: northern lights over a lake. The curtains hang in the sky as real
 * sheets: a ray climbs through 22 heights and gathers light wherever it is
 * close to a fold, green at the hem, violet at the top. Below the hills the
 * lake shows the same sky upside down (one march per pixel either way).
 */
const shader: SceneShader = {
  still: 8,
  code: `
float hills(float x, float k) {
  float s = uSeed.x * 60. + k * 17.;
  return noise(vec2(x * 1.7 + s, k)) * .13 + noise(vec2(x * 5. + s, k + 3.)) * .045 + noise(vec2(x * 17. + s, k + 5.)) * .012;
}
// How far a point is from a curtain that winds from the horizon to above our heads.
float curtain(vec2 q, float k, float t, out float along) {
  float z = q.y, side = k * 2. - 1.;
  if (uSeed.x < .5) side = -side;
  float a = z * (1.15 - .25 * k) + uSeed.y * 20. + k * 2.6 + t, b = z * 2.7 - t * 1.6 + uSeed.z * 20. + k;
  float wide = .20 + .19 * z;
  float x = side * (.10 + .20 * z) + wide * sin(a) * .85 + .10 * sin(b) * wide;
  float steep = .19 * sin(a) * .85 + wide * (cos(a) * (1.15 - .25 * k) * .85 + .27 * cos(b)) + side * .20;
  along = z * 1.0 + x * .8;
  return abs(q.x - x) * inversesqrt(1. + steep * steep);
}
// Bright and dark along the sheet; a bright ray also reaches higher.
float rays(vec2 a, vec2 b, float even, float k) {
  float r = smoothstep(.18, .85, mix(noise(a) * .6 + noise(b) * .4, .52, even));
  return (.12 + 1.5 * r) * exp(-k * 2.2 * (1. - r));
}
vec3 lights(vec3 d, float jitter) {
  vec3 sum = vec3(0);
  float t = uTime * .045;
  for (int i = 0; i < 22; i++) {
    float k = (float(i) + jitter) / 22.;
    // Lower slices lie closer together: the hem is where it is sharp.
    float high = 1. + 1.7 * k * (.3 + .7 * k);
    vec2 q = d.xz * high / (d.y + .10);
    float rise = smoothstep(0., .06, k) * exp(-k * 2.5);
    vec3 tint = mix(glow(uA) * (.5 + .55 * glow(uA)), glow(uB), smoothstep(.10, .55, k));
    tint = mix(tint, glow(uC), .6 * smoothstep(.12, .0, k));
    float far = exp(-q.y * .17), thin = 1. / (.045 + .016 * q.y);
    float l1, l2;
    float d1 = curtain(q, 0., t, l1), d2 = curtain(q, 1., t * .8, l2);
    // Rays stand in the sheet and wander along it. Far away they are finer than
    // the steps of the march: evened out.
    float even = smoothstep(2.2, 6., q.y) * .8;
    float sheet = .022 * exp(-d1 * thin * .2) + .012 * exp(-d2 * thin * .2);
    // Most of the sky is no curtain: the costly part is left out there.
    if (d1 * thin < 5.) sheet += exp(-d1 * thin) * rays(vec2(l1 * 7. + t * 8., t * 3.), vec2(l1 * 23. - t * 9., 4.), even, k);
    if (d2 * thin < 5.) sheet += exp(-d2 * thin) * rays(vec2(l2 * 7. - t * 7., 9. + t * 2.), vec2(l2 * 21. + t * 8., 14.), even, k) * .55;
    sum += tint * sheet * rise * far;
  }
  return sum * .68;
}
vec3 scene(vec2 frag) {
  float m = min(uRes.x, uRes.y);
  vec2 p = (frag - vec2(uFocus.x, 0.) * uRes) / m;
  float shore = uRes.y / m * .235;
  float y = p.y - shore;
  float up = abs(y);
  vec2 s = vec2(p.x, up);
  float wet = step(y, 0.);
  if (wet > .5) {
    // Ripples: wide near us, fine far away.
    float far = up + .035;
    s.x += (noise(vec2(p.x * 9., 1.9 / far + uTime * .35)) - .5) * .10 * smoothstep(0., .2, up);
    s.y = up * 1.25 + (noise(vec2(p.x * 3. + 7., 2.6 / far - uTime * .5)) - .5) * .10 * smoothstep(0., .1, up);
    s.y = max(s.y, .0);
  }
  vec3 d = normalize(vec3(s.x, s.y * .95 + .02, 1.05));
  vec3 c = mix(uBg * 1.1 + glow(uA) * .014, uBg * .35, smoothstep(0., .9, s.y));
  // The far hills hide the lowest part of the sky.
  vec3 a = s.y < .015 ? vec3(0) : lights(d, mix(.5, hash1(frag), smoothstep(.02, .3, s.y)));
  c += a;
  // Stars, not in the water.
  vec2 g = s * 33., id = floor(g);
  vec3 h = hash3(id + 3.);
  vec2 o = g - id - .2 - .6 * h.xy;
  c += (1. - wet) * step(.84, h.z) * exp(-dot(o, o) * 190.) * (.5 + .5 * sin(uTime * (.5 + h.x) + h.y * 40.) * .5) * vec3(.8, .9, 1.) * (.4 + 1.6 * h.x) * smoothstep(.02, .3, s.y);
  // Two rows of hills, the far one in haze.
  float back = hills(p.x, 1.) * 1.25 + .015, front = hills(p.x + 3., 2.) * .75;
  float px = 1.5 / m;
  vec3 haze = uBg * .9 + glow(uA) * .014;
  c = mix(c, haze * (.55 + .5 * s.y / back), smoothstep(px, -px, s.y - back));
  c = mix(c, uBg * .16, smoothstep(px, -px, s.y - front));
  if (wet > .5) c = c * mix(.62, .30, smoothstep(0., .5, up)) + glow(uA) * .05 * exp(-up * 60.);
  return c;
}`,
};
export default shader;
