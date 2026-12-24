import { vi } from 'vitest';

/** Enough of a WebGL context for the layer: it counts draws and can be lost. */
export function fakeGl(over: Record<string, unknown> = {}) {
  const gl: any = {
    draws: 0, lost: false, released: 0, times: [] as number[], gains: [] as number[],
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => { gl.released++; } } : null),
    isContextLost: () => gl.lost,
    createProgram: () => ({}), createShader: () => ({}), createBuffer: () => ({}),
    getProgramParameter: () => true,
    getUniformLocation: (_: unknown, n: string) => n,
    uniform1f: (n: string, v: number) => { if (n === 'uTime') gl.times.push(v); if (n === 'uGain') gl.gains.push(v); },
    drawArrays: () => { gl.draws++; },
  };
  for (const f of ['bindBuffer', 'bufferData', 'shaderSource', 'compileShader', 'attachShader', 'bindAttribLocation', 'linkProgram', 'getShaderInfoLog', 'getProgramInfoLog',
    'deleteShader', 'deleteProgram', 'useProgram', 'enableVertexAttribArray', 'vertexAttribPointer', 'uniform2f', 'uniform3f', 'uniform4f', 'viewport']) gl[f] = () => null;
  return Object.assign(gl, over);
}

/** Every canvas made from now on gets one of these contexts. */
export function installGl(make: (options: WebGLContextAttributes) => any = () => fakeGl()) {
  const made: any[] = [];
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string, options: WebGLContextAttributes) => {
    if (kind !== 'webgl') return null;
    const gl = make(options);
    if (gl) made.push(gl);
    return gl;
  }) as any);
  return { made, spy };
}
