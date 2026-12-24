/**
 * What all scene shaders share. A scene returns linear light; `main` makes it a
 * colour, adds half a step of noise against banding, and holds it below uCap.
 *
 * highp is required (gl.ts checks it): no hash here is built on sin().
 */
export const HEAD = `precision highp float;
uniform vec2 uRes;    // buffer, pixels
uniform vec2 uView;   // window, CSS pixels
uniform vec2 uFocus;  // middle of the main part of the app, 0 to 1
uniform float uTime;  // seconds, starts again after two hours
uniform vec4 uSeed;   // four numbers 0 to 1 from the theme's seed
uniform vec3 uBg, uA, uB, uC; // page, accent, second accent, spark: linear
uniform float uCap, uGain;
uniform vec2 uShift;  // scrolled windows, and tilt

float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
vec3 hash3(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
float noise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3. - 2. * f);
  return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
}
mat2 rot(float a) { float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }
float lum(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
/** The same hue at a chosen strength, so a dark accent still glows. */
vec3 glow(vec3 c) { return c / max(max(c.r, max(c.g, c.b)), .02); }
`;

export const TAIL = `
void main() {
  vec3 c = scene(gl_FragCoord.xy) * uGain;
  c = pow(1. - exp(-max(c, 0.)), vec3(.4545));
  c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.;
  gl_FragColor = vec4(min(c, 1.) * uCap, 1.);
}`;
