import type { SceneShader } from './look';

/**
 * Event Horizon: light really is bent here. Every pixel follows its ray past a
 * black hole (Schwarzschild, radius 1), about 25 steps, 60 where it nearly
 * falls in. It meets the glowing disc in front, and again where the hole lifts
 * the far side of the disc over its own shadow. The side that turns towards us is brighter (Doppler).
 */
const shader: SceneShader = {
  still: 9,
  code: `
// Streaks along the orbit: smooth noise that closes after one round of n cells.
float ringNoise(float r, float a, float n) {
  vec2 p = vec2(r, a * n);
  vec2 i = floor(p), f = p - i;
  f = f * f * (3. - 2. * f);
  vec2 y = mod(vec2(i.y, i.y + 1.), n);
  return mix(mix(hash1(vec2(i.x, y.x)), hash1(vec2(i.x + 1., y.x)), f.x), mix(hash1(vec2(i.x, y.y)), hash1(vec2(i.x + 1., y.y)), f.x), f.y);
}
float streaks(float r, float a) {
  float n = ringNoise(r * 2.2, fract(a), 7.) * .5 + ringNoise(r * 6. + 40., fract(a + r * .02), 13.) * .33 + ringNoise(r * 17. + 90., fract(a), 19.) * .17;
  return n;
}
// Inner rings turn faster. Two copies take turns, so the winding up never gets tight.
float disc(float r, float a) {
  float w = 1.5 * pow(r, -1.5);
  float t = uTime / 26.;
  float k = fract(t), k2 = fract(t + .5);
  float s1 = streaks(r, a - w * k * 6.5 + hash1(vec2(floor(t), 3.)));
  float s2 = streaks(r, a - w * k2 * 6.5 + hash1(vec2(floor(t + .5), 7.)));
  return mix(s2, s1, 1. - abs(2. * k - 1.));
}
vec3 sky(vec3 d) {
  vec2 q = vec2(atan(d.x, d.z), asin(clamp(d.y, -1., 1.)));
  float cloud = noise(q * 2.3 + uSeed.xy * 40.) * .6 + noise(q * 5.1 + 9.) * .4;
  float band = exp(-pow((q.y + q.x * .5 - .1) * 1.6, 2.));
  vec3 c = uBg * .6 + glow(uA) * .035 * band * cloud * cloud + glow(uB) * .012 * band * smoothstep(.5, .9, cloud);
  for (int i = 0; i < 2; i++) {
    float k = i == 0 ? 34. : 70.;
    vec2 g = q * k, id = floor(g);
    vec3 h = hash3(id + float(i) * 57.);
    vec2 o = g - id - .2 - h.xy * .6;
    float tw = .75 + .25 * sin(uTime * (.4 + h.x) + h.y * 40.);
    c += mix(glow(uA), vec3(1), .6) * tw * step(.945, h.z) * exp(-dot(o, o) * (i == 0 ? 150. : 70.)) * (i == 0 ? 1.8 : .35);
  }
  return c;
}
vec3 scene(vec2 frag) {
  bool tall = uRes.y > uRes.x;
  vec2 p = (frag - vec2(uFocus.x, .485) * uRes) / min(uRes.x, uRes.y);
  float side = uSeed.x < .5 ? -1. : 1.;
  p *= rot(side * (.18 + .38 * uSeed.y) + .03 * sin(uTime * .05));
  if (!tall) p *= 1.12;
  float up = .11 + .13 * uSeed.z + .025 * sin(uTime * .037);
  vec3 ro = vec3(0, sin(up), -cos(up)) * 15.;
  vec3 f = normalize(-ro), r = normalize(cross(vec3(0, 1, 0), f)), u = cross(f, r);
  vec3 v = normalize(f * 1.12 + r * p.x + u * p.y);
  // Far away the ray is straight: begin where it comes near.
  float b = dot(ro, v), c2 = dot(ro, ro) - 132.;
  float d0 = b * b - c2;
  vec3 x = ro + v * max(0., -b - sqrt(max(d0, 0.)));
  vec3 l = cross(x, v);
  float h2 = dot(l, l), miss = sqrt(h2);
  float hits = 0.;
  vec3 light = vec3(0);
  float see = 1., near = 99.;
  vec3 start = v;
  for (int i = 0; i < 60; i++) {
    float r2 = dot(x, x), rr = sqrt(r2);
    near = min(near, rr);
    if (rr < 1. || rr > 13.) break;
    float ds = .05 + max(rr - 1., 0.) * .2;
    vec3 was = x;
    v -= 1.5 * h2 * x / (r2 * r2 * rr) * ds;
    x += v * ds;
    if (was.y * x.y < 0.) {
      hits += 1.;
      vec3 hit = mix(was, x, was.y / (was.y - x.y));
      float q = length(hit);
      float in1 = smoothstep(2.5, 3.2, q) * smoothstep(9.8, 4., q);
      // Later pictures of the disc crowd into a line finer than a pixel: the ring below stands for them.
      if (hits > 1.5) in1 *= smoothstep(2.62, 2.85, miss);
      if (in1 > 0.) {
        float a = atan(hit.z, hit.x) / 6.2831853 + .5;
        float n = disc(q, a * -side);
        float body = in1 * smoothstep(.16, .8, n + .22 * in1);
        vec3 to = vec3(hit.z, 0, -hit.x) / q * side;
        float beam = 1. / (1. + .8 * inversesqrt(q) * dot(to, normalize(v)));
        beam = beam * beam * beam;
        float hot = pow(3. / q, 1.7);
        vec3 tint = mix(glow(uB) * (.55 + .45 * glow(uB)), mix(glow(uC), vec3(1), .35), clamp(hot * 1.1 * n * n + .1 * (beam - 1.), 0., 1.));
        light += see * tint * body * hot * beam * (.15 + 2.2 * n * n) * 2.1;
        see *= 1. - .82 * body;
      }
    }
  }
  if (near > 1.02 && see > .01) light += see * sky(normalize(v));
  // The thin ring of light that went all the way round: rays that miss by 2.6 radii.
  light += see * mix(glow(uC), vec3(1), .1) * .8 * exp(-pow((miss - 2.65) * 32., 2.));
  // Glow in the lens: light that spills over the edge of the shadow.
  light += glow(uB) * .03 * exp(-length(p) * 3.) * smoothstep(1.5, 2.6, near);
  return light;
}`,
};
export default shader;
