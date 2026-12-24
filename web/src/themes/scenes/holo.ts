import type { SceneShader } from './look';

/**
 * Holo Foil: the foil of a rare trading card, softly creased. One rainbow lies
 * over the whole sheet and one gloss runs across it; large facets, each tilted
 * its own way, bend both. At its edge every facet lies flat, so one runs into
 * the next without a hard line behind the text. They move when the phone is
 * tilted, when the chat is scrolled, and slowly with the lamp.
 */
const shader: SceneShader = {
  still: 5,
  shifts: true,
  code: `
// Spectral colours, pure and equally bright, without the brown and olive between them.
vec3 rainbow(float x) {
  vec3 c = clamp(abs(fract(x + vec3(0., .667, .333)) * 6. - 3.) - 1., 0., 1.);
  c = c * c * (3. - 2. * c);
  c += min(c.r, c.g) * vec3(.10, .0, .55);
  return c / (.35 + dot(c, vec3(.30, .62, .12)));
}
vec3 scene(vec2 frag) {
  float m = min(uRes.x, uRes.y);
  vec2 p = (frag - .5 * uRes) / m;
  float t = uTime * .07;
  vec2 lamp = vec2(sin(t) + uShift.x * 1.6, .8 * cos(t * .71) + uShift.y * 1.2);
  // Shards: cells of ice, each split into wedges round its middle.
  vec2 g = p * rot(uSeed.x * 6.) * 1.9 + uSeed.yz * 30.;
  vec2 id = floor(g), mid = vec2(0), cell = id;
  float best = 9., next = 9.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = id + vec2(float(i), float(j));
    vec3 h = hash3(c);
    vec2 o = c + .5 + (h.xy - .5) * .9 - g;
    float d = dot(o, o);
    if (d < best) { next = best; best = d; mid = o; cell = c; } else next = min(next, d);
  }
  vec3 hc = hash3(cell + 40.);
  float turn = atan(mid.y, mid.x) / 6.2831853 + .5 + hc.x;
  float parts = 3. + floor(hc.y * 3.);
  float part = fract(turn) * parts, wedge = floor(part);
  // Distance to the nearest edge of the shard, as a share of the facet.
  float off = min(sqrt(next) - sqrt(best), min(part - wedge, wedge + 1. - part) * 6.28 / parts * length(mid));
  float plain = smoothstep(.0, .26, off);
  vec3 h = mix(vec3(.5), hash3(cell * 3. + wedge * 7. + 5.), plain);
  vec2 tilt = h.xy * 2. - 1.;
  // The rainbow of the sheet, bent a little by every shard.
  float over = dot(p, vec2(.62, .78));
  float bend = dot(tilt, lamp) * .42 + dot(mid, tilt) * .30;
  float x = over * .95 + .10 * sin(p.x * 3. + t * 3.) + bend + t * .6;
  vec3 hue = rainbow(x);
  hue = mix(hue, mix(glow(uA), glow(uB), .5 + .5 * sin(x * 6.28)) * 1.3, .30);
  // The gloss: two soft bands that travel; a shard is in it sooner or later than its neighbour.
  float gloss = .5 + .5 * cos(6.2831853 * (over * .62 - lamp.x * .32 + lamp.y * .2 + (h.z - .5) * .34 + bend * .3));
  gloss = gloss * gloss * gloss;
  float silver = .5 + .5 * cos(6.2831853 * (h.x + bend * 1.4));
  vec3 c = uBg * .6 + mix(uB * .5, uA * .5, h.y) * (.006 + .05 * silver * silver);
  // Out of the gloss only the cool end of the spectrum is left.
  vec3 dim = hue * vec3(.45, .55, 1.3) + glow(uB) * .12;
  c += dim * (.030 + .06 * silver * silver) + mix(dim, hue, smoothstep(.05, .4, gloss)) * .52 * gloss;
  c += vec3(1.) * pow(gloss, 3.) * (.05 + .30 * pow(silver, 4.));
  // One side of a facet catches a little more light, and the crease a thin line of it.
  c *= .86 + .28 * smoothstep(-.6, .6, dot(mid, tilt));
  c *= 1.10 - .10 * plain;
  // Glitter pressed into the foil.
  vec2 q = p * 70.;
  q.x += 9. * hash1(vec2(floor(q.y), 3.));
  vec2 k = floor(q);
  vec3 z = hash3(k + 9.);
  vec2 o = q - k - .25 - z.xy * .5;
  float flash = pow(.5 + .5 * cos(6.2831853 * (z.z * 5. + dot(lamp, z.xy * 5. - 2.5))), 20.);
  c += mix(rainbow(z.x + x), vec3(1), .5) * 1.2 * flash * exp(-dot(o, o) * 90.);
  return c;
}`,
};
export default shader;
