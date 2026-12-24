import type { SceneShader } from './look';
const shader: SceneShader = { still: 6, code: `
vec3 scene(vec2 f) {
  vec2 p = (f - .5 * uRes) / min(uRes.x, uRes.y);
  float n = noise(p * 3. + vec2(uTime * .3, uSeed.x * 50.));
  return mix(uA, uC, n) * (.2 + n * n);
}` };
export default shader;
