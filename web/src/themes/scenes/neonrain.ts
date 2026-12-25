import type { SceneShader } from './look';

/**
 * Neon Rain: a wet window at night with a neon street behind it, out of focus.
 * Every drop is a small lens: it shows the street sharp and upside down. The
 * street is worked out once per pixel, at the place the glass bends it to.
 */
const shader: SceneShader = {
  still: 11,
  code: `
float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
vec3 neon(float h) { return h < .4 ? glow(uB) : h < .78 ? glow(uA) : glow(uC); }

// The street. soft 1 = seen through fogged glass, 0 = inside a drop.
vec3 street(vec2 p, float soft) {
  float far = exp(-pow((p.y + .16) * 2.6, 2.));
  vec3 c = uBg * .5 + mix(glow(uB), glow(uA), smoothstep(-.5, .5, p.x + .3 * sin(uSeed.x * 9.))) * .07 * far;
  // Houses left and right, with lit windows.
  float wall = smoothstep(.10, .42, abs(p.x + .04) + .10 * p.y);
  vec2 w = p * vec2(17., 13.), wi = floor(w), wf = abs(w - wi - .5);
  float lit = step(.72, hash1(wi + 31.)) * wall * smoothstep(-.25, .05, p.y);
  c += mix(glow(uC), glow(uA), hash1(wi + 7.)) * lit * smoothstep(.5, .5 - .12 - .35 * soft, max(wf.x, wf.y)) * mix(.26, .09, soft);
  // Neon signs hang on them.
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    vec3 h = hash3(vec2(k * 7. + 3., uSeed.y * 90.));
    float side = mod(k, 2.) * 2. - 1.;
    vec2 q = p - vec2(side * (.27 + .16 * h.x), .12 + (k - 1.) * .19 + .1 * h.y);
    float d = abs(box(q, vec2(.026 + .02 * h.z, .09 + .06 * h.x)) - .008);
    float tube = exp(-d * mix(120., 26., soft)) + .22 * exp(-d * 9.);
    c += (i < 2 ? (i < 1 ? glow(uB) : glow(uA)) : neon(h.z)) * tube * mix(2.4, 1.1, soft);
  }
  // Lights out of focus: discs with a bright edge. Two rows of them are cars.
  for (int i = 0; i < 5; i++) {
    float k = float(i), z = 3.1 + k * 1.15;
    vec2 g = p * z + vec2(uSeed.z * 50. + k * 3.7, k * 5.3 + .4);
    if (i > 2) g.x += uTime * (i == 3 ? .10 : -.075);
    vec2 id = floor(g);
    vec3 h = hash3(id + k * 19.);
    float r = .16 + .22 * h.x;
    float d = length(g - id - .5 - (h.yz - .5) * (1. - 2. * r)) / r;
    float e = .10 + .28 * soft;
    float disc = smoothstep(1., 1. - e, d) * (.55 + .45 * smoothstep(.3, .9, d));
    float y = p.y + (i > 2 ? .24 : .08);
    c += neon(fract(h.y * 7.3 + h.z)) * disc * step(.42, hash1(id + 5.)) * exp(-y * y * (i > 2 ? 40. : 9.)) * (.45 + .3 * h.z);
  }
  // Wet asphalt mirrors it all as long smears.
  float down = smoothstep(-.26, -.62, p.y);
  float smear = noise(vec2(p.x * 13. + 4., p.y * 1.4 + uTime * .05));
  c += mix(glow(uB), glow(uA), noise(vec2(p.x * 5. + uSeed.w * 30., 2.))) * down * smear * smear * .55;
  return c;
}

// One sheet of drops running down. xy = where in the drop (-1..1), z = drop, w = wiped trail.
vec4 runs(vec2 p, float n, float t) {
  const float TALL = 5.;
  float col = floor(p.x * n);
  vec2 hc = vec2(hash1(vec2(col, n)), hash1(vec2(col, n + 9.)));
  float y = p.y * n / TALL + hc.x * 17. + t * (.6 + .5 * hc.y);
  float row = floor(y);
  vec3 h = hash3(vec2(col, row) + n);
  if (h.z < .35) return vec4(0);
  vec2 f = vec2(fract(p.x * n), y - row);
  float bend = sin(p.y * n * 1.7 + h.x * 6.) * .07 + sin(p.y * n * .6 + h.y * 9.) * .09;
  float x = f.x - .5 - bend - (h.x - .5) * .24;
  // It sticks, then slips.
  float s = fract(t * .23 + h.y);
  float at = .26 - .14 * (smoothstep(.55, .95, s) - s);
  float r = .13 + .09 * h.x;
  vec2 d = vec2(x, (f.y - at) * TALL);
  d.y *= d.y > 0. ? .68 : 1.08;
  float o = length(d) / r;
  float drop = smoothstep(1., .86, o);
  float up = (f.y - at) / (1. - at);
  float trail = step(0., up) * smoothstep(r * .75, r * .5, abs(x)) * smoothstep(1., .25, up);
  // Small beads stay behind in the trail.
  float by = p.y * n * 1.9, bi = floor(by);
  float br = r * .52 * hash1(vec2(bi, col)) * smoothstep(.95, .1, up) * step(.08, up);
  vec2 bd = vec2(x + (hash1(vec2(col, bi)) - .5) * .06, (by - bi - .5) / 1.9);
  float bo = length(bd) / max(br, .001);
  float bead = smoothstep(1., .75, bo) * step(.02, br);
  return drop > bead ? vec4(d / r, drop, trail) : vec4(bd / max(br, .02), bead, trail);
}
// Drops that sit still, grow and dry up.
vec3 still(vec2 p, float n, float t) {
  // Turned and with every row pushed sideways, so that no grid shows.
  vec2 g = rot(.5 + n) * p * n;
  g.x += 7. * hash1(vec2(floor(g.y), n));
  vec2 id = floor(g);
  vec3 h = hash3(id + n * 3.);
  if (h.z > .62) return vec3(0);
  float life = fract(t * (.018 + .02 * h.x) + h.z * 1.6);
  float r = (.09 + .22 * h.y * h.y) * smoothstep(0., .12, life) * smoothstep(1., .7, life);
  vec2 d = (g - id - .5 - (vec2(h.x, fract(h.z * 9.)) - .5) * (.96 - 2. * r)) * rot(.5 + n) / max(r, .02);
  d.x += .12 * sin(d.y * 2. + h.x * 9.);
  return vec3(d, smoothstep(1., .8, length(d)) * step(.03, r));
}
vec3 scene(vec2 frag) {
  float m = min(uRes.x, uRes.y);
  vec2 p = (frag - vec2(uFocus.x, .5) * uRes) / m;
  vec2 q = p * (uRes.x > uRes.y ? .8 : 1.) + uSeed.xy * 7.;
  vec4 a = runs(q, 4.4, uTime * .16);
  vec4 b = runs(q + 3.3, 8., uTime * .12);
  vec3 s = still(q, 13., uTime), s2 = still(q + 5., 27., uTime);
  float wiped = max(a.w, b.w);
  vec3 lens = vec3(s2.xy, s2.z * (1. - wiped));
  float tiny = s2.z;
  if (s.z * (1. - wiped) > lens.z) { lens = vec3(s.xy, s.z * (1. - wiped)); tiny = 0.; }
  if (b.z > .01) lens = b.xyz;
  if (a.z > .01) lens = a.xyz;
  if (max(a.z, b.z) > .01) tiny = 0.;
  float in1 = lens.z;
  vec2 n = lens.xy * min(1., 1. / max(length(lens.xy), .001));
  float o = min(dot(n, n), 1.);
  vec2 see = p * (1. - .35 * in1) - n * in1 * (.16 + .34 * o);
  vec3 c = street(see, max((1. - in1) * (1. - .7 * wiped), tiny * .5));
  // Fog on the glass, wiped away where a drop ran.
  c = mix(c * .6 + (glow(uA) + glow(uB)) * .003, c * mix(1.25, 1.5, in1), max(in1, wiped));
  // A dark lower edge and a small light above make it a drop.
  c *= 1. - in1 * smoothstep(.55, 1., o) * .7;
  c += in1 * vec3(.75, .85, 1.) * smoothstep(.34, .1, length(n - vec2(-.34, .46))) * .5;
  return c;
}`,
};
export default shader;
