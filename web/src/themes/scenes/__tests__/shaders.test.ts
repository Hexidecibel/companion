// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain script, shared with vite.config.ts
import { glslMin, minifyShaders } from '../../../../scripts/glsl-min.mjs';
import { SCENES } from '../../spec';
import { HEAD, TAIL } from '../common';
import { loadScene } from '../index';

describe('shaders', () => {
  it('there is one for every scene a theme can name', async () => {
    for (const id of SCENES) {
      const s = await loadScene(id);
      expect(s?.code, id).toMatch(/vec3 scene\(vec2 frag\)/);
      expect(s?.still, id).toBeGreaterThan(0);
    }
  });

  it('keep the brightness limit in one place, and avoid what phones do badly', async () => {
    expect(TAIL).toContain('uCap');
    for (const id of SCENES) {
      const { code } = (await loadScene(id))!;
      expect(code, id).not.toMatch(/gl_FragColor|uCap|uGain|texture2D/);
      // A hash made of the sine of a large number falls apart on phones.
      expect(code, id).not.toMatch(/fract\(\s*sin/);
    }
    expect(HEAD).toContain('precision highp float');
  });

  it('are made smaller without changing what they say', () => {
    expect(glslMin('float a = b - -c; // x\n  /* y */ a -= 1. + b;')).toBe('float a=b - -c;a -=1.+b;');
    for (const f of readdirSync('src/themes/scenes').filter((n) => n.endsWith('.ts'))) {
      const source = readFileSync(`src/themes/scenes/${f}`, 'utf8');
      const small = minifyShaders(source);
      expect(small.split('`').length, f).toBe(source.split('`').length);
      if (/^\s*code: `/m.test(source)) expect(small.length, f).toBeLessThan(source.length * 0.95);
    }
  });
});
