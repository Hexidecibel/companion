import type { SceneShader } from './look';

/**
 * Deep Sea: glowing jellyfish rise and sink in water lit from far above. Each
 * one is drawn as a clear shell (bright where one looks along its skin), with
 * ribs, a glowing heart, a rim of lights, frilled arms and eleven tentacles
 * that follow the beat of the bell.
 */
const shader: SceneShader = {
  still: 7,
  code: `
// p in bell widths, y up. Returns light.
vec3 jelly(vec2 p, float beat, float id, vec3 skin, vec3 heart, float px) {
  // Quick squeeze, slow opening.
  float s = .5 + .5 * sin(beat + .55 * sin(beat));
  float w = 1. - .20 * s, h = .78 + .16 * s;
  if (abs(p.x) > 1.9 || p.y > 1.3) return vec3(0);
  vec3 c = vec3(0);
  float y = p.y;
  // Outline: a dome that curls in below the rim.
  float at = y > 0. ? sqrt(max(1. - y * y / (h * h), 0.)) : 1. - (.10 + .9 * s) * y * y * 3.;
  float half1 = w * at;
  float u = p.x / max(half1, .05);
  float lon = asin(clamp(u, -1., 1.));
  float hem = -.22 + .018 * cos(lon * 16.) + .03 * cos(lon * 2.);
  float len = y > 0. ? length(vec2(p.x / w, y / h)) : abs(u);
  float inside = smoothstep(1. + px, 1. - px, len) * smoothstep(hem - px, hem + px, y);
  if (inside > 0.) {
    float up = clamp(y / h, -.3, 1.);
    float rim = pow(clamp(len, 0., 1.), 7.);
    // Canals run from the crown to the hem, close together towards the sides.
    float lines = pow(abs(cos(lon * 8. + .2)), 14.) * smoothstep(.98, .55, up) * (.35 + .65 * smoothstep(.5, -.2, up));
    // The underside shows through as a second, lower dome.
    float under = length(vec2(p.x / (w * .74), (y + .16) / (h * .74)));
    float vault = exp(-pow((under - 1.) * 9., 2.)) + .35 * smoothstep(1.05, .4, under);
    c += inside * skin * (.035 + 1.05 * rim + .42 * lines + .16 * vault);
    // Heart: a soft lantern that hangs from the crown.
    vec2 q = vec2(p.x * 2.4, (y - .16 * h) * 1.7);
    float lamp = exp(-dot(q, q) * 1.8);
    c += inside * heart * lamp * (.75 + .5 * lines + .3 * sin(q.x * 9.) * sin(q.x * 9.));
    // A sheen on the wet crown, and a fine lit seam along the hem.
    c += inside * vec3(.8, .92, 1.) * .34 * exp(-150. * pow(abs(length(vec2(p.x / w, y / h)) - .83), 2.)) * smoothstep(.45, 1., dot(normalize(p + vec2(0, .2)), vec2(-.55, .83)));
    c += mix(heart, vec3(1), .3) * exp(-pow((y - hem - .02) * 40., 2.)) * (.35 + .65 * pow(abs(cos(lon * 16.)), 4.)) * inside;
  }
  // Glow around the whole animal.
  c += skin * .07 * exp(-dot(p * vec2(1., .9), p) * 1.5);
  float d = -.17 - y;
  if (d > 0.) {
    float t = beat * .5;
    // Arms: two frilled ribbons.
    for (int i = 0; i < 2; i++) {
      float k = float(i) * 2. - 1.;
      float x = k * (.12 + .05 * d) + .13 * d * sin(d * 1.9 - t * 1.6 + k + id);
      // Folds of thin skin: light where the sheet turns its edge to us.
      float fold = sin(d * 13. - t * 1.4 + 3. * noise(vec2(d * 3. - t * .3, id + k * 3.)));
      float wide = (.09 + .035 * fold) * smoothstep(-.05, .3, d) * smoothstep(2.7, .2, d) + .004;
      float e = (p.x - x) / wide;
      float veil = exp(-e * e * 1.6);
      float seam = exp(-pow((e - .55 * fold) * 3.2, 2.));
      c += mix(heart, skin, .4) * (veil * .26 + seam * .55) * smoothstep(2.6, .3, d);
    }
    for (int i = 0; i < 11; i++) {
      float k = (float(i) - 5.) / 5.;
      float x = sin(k * 1.45) * w * .93 * (1. - .10 * d) + (.05 + .10 * d) * sin(d * 2.3 - t * 2. + k * 1.7 + id) + .04 * sin(d * 5.1 - t * 2.6 + k * 7.);
      float line = exp(-abs(p.x - x) / (.006 + px * .7));
      float spots = .55 + .45 * pow(.5 + .5 * sin(d * 21. + k * 9.), 3.);
      c += skin * line * spots * exp(-d * .75) * smoothstep(3.6, 2., d) * (.55 + .35 * hash1(vec2(float(i), 4.)));
    }
  }
  return c;
}
vec3 scene(vec2 frag) {
  float m = min(uRes.x, uRes.y);
  vec2 p = (frag - vec2(uFocus.x, .5) * uRes) / m;
  float hi = uRes.y / m * .5;
  float t = uTime;
  // Water: light from above, dark below.
  float depth = (hi - p.y) / (2. * hi);
  vec3 water = mix(glow(uA) * .085 + uBg, uBg * .5, smoothstep(0., .75, depth));
  // Beams of light that sway.
  vec2 from = p - vec2(-.25 + .5 * uSeed.x, hi + .55);
  float a = from.x / -from.y;
  float beam = noise(vec2(a * 7. + uSeed.y * 30., t * .09)) * .6 + noise(vec2(a * 17. - 4., t * .13 + 5.)) * .4;
  water += glow(uA) * .34 * smoothstep(.42, .95, beam) * exp(-depth * 3.2) * smoothstep(1.6, .3, abs(a));
  vec3 c = water;
  // Three animals: far ones are small, dim and take on the colour of the water.
  for (int i = 0; i < 3; i++) {
    float k = float(i);
    vec3 h = hash3(vec2(k + 2., uSeed.z * 70.));
    float side = (mod(k, 2.) * 2. - 1.) * (uSeed.w < .5 ? 1. : -1.);
    float size = i == 0 ? .10 : i == 1 ? .15 : .25;
    float beat = t * (i == 2 ? 1.15 : 1.5) + h.x * 6.3;
    vec2 at = vec2(side * (i == 0 ? .33 : i == 1 ? .27 : .06), hi * (i == 0 ? .10 : i == 1 ? -.38 : .34));
    if (uRes.x > uRes.y) { at.x *= 1.45; at.y -= .02; size *= .82; }
    at += vec2(.06 * sin(t * .05 + h.y * 6.), .07 * sin(t * .07 + h.z * 6.) + size * .10 * sin(beat - 1.));
    vec2 q = (p - at) * rot(side * (.16 + .18 * h.y) + .05 * sin(t * .1 + k)) / size;
    vec3 skin = i == 1 ? glow(uA) : glow(uB), heart = i == 1 ? glow(uB) : glow(uC);
    float near = i == 0 ? .45 : i == 1 ? .7 : 1.;
    c += jelly(q, beat, h.z * 20., skin, heart, 1.6 / m / size) * near;
  }
  // Snow of the sea, two sizes.
  for (int i = 0; i < 2; i++) {
    float k = float(i);
    vec2 g = p * (i == 0 ? 9. : 21.) + vec2(sin(t * .06 + k) * .8, t * (i == 0 ? .10 : .13)) + k * 7.;
    vec2 id = floor(g);
    vec3 h = hash3(id + k * 31.);
    vec2 o = g - id - .5 - (h.xy - .5) * .6;
    c += (glow(uA) + .3) * step(.62, h.z) * exp(-dot(o, o) * (i == 0 ? 130. : 80.) / (.25 + h.y)) * (i == 0 ? .26 : .13) * (.3 + h.x) * (.5 + .5 * sin(t * .5 + h.x * 30.));
  }
  return c;
}`,
};
export default shader;
