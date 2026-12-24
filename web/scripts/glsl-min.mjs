/** Takes comments, line breaks and spare spaces out of the shaders in src/themes/scenes: a quarter of their size. */
export const glslMin = (code) => code
  .replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ')
  .replace(/ ?([;{}(),=*/<>?:&|]) ?/g, '$1')
  // "a - -b" must not become "a--b".
  .replace(/ ([+-]) (?![+-])/g, '$1')
  .trim();

/** Shaders are the only template strings in those files that contain "vec3 " or "precision ". */
export const minifyShaders = (source) => source.replace(/`([^`$]*)`/g, (all, code) => (/\b(vec3|precision|void) /.test(code) ? `\`${glslMin(code)}\`` : all));
