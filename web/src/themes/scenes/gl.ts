/** The WebGL part of a scene: one triangle, one program. Used by the layer behind the app and by the still pictures. */
import { HEAD, TAIL } from './common';
import type { SceneLook } from './look';
import { random } from '../texture';

export interface Frame {
  time: number;
  gain: number;
  /** Window in CSS pixels. */
  view: [number, number];
  shift: [number, number];
}

const NAMES = ['uRes', 'uView', 'uFocus', 'uTime', 'uSeed', 'uBg', 'uA', 'uB', 'uC', 'uCap', 'uGain', 'uShift'] as const;
type Uniforms = Record<(typeof NAMES)[number], WebGLUniformLocation | null>;

const linear = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
};

/** Middle of the chat next to the sidebar on a wide window, else the middle of the screen. */
const focus = ([w]: [number, number]): number => (w > 768 ? (284 + w) / 2 / w : 0.5);

export class SceneGl {
  private program: WebGLProgram | null = null;
  private at: Uniforms | null = null;
  private seed = [0, 0, 0, 0];

  private constructor(readonly canvas: HTMLCanvasElement, private readonly gl: WebGLRenderingContext, /** Drawn by the processor: too expensive to move. */ readonly software: boolean) {}

  static open(canvas: HTMLCanvasElement): SceneGl | null {
    const options: WebGLContextAttributes = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'low-power' };
    try {
      let software = false;
      let gl = canvas.getContext('webgl', { ...options, failIfMajorPerformanceCaveat: true });
      if (!gl) {
        software = true;
        gl = canvas.getContext('webgl', options);
      }
      if (!gl) return null;
      // With 16 bits the noise falls apart: rather the still gradient than a broken picture.
      const high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
      if (!high || high.precision < 23) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return null;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      return new SceneGl(canvas, gl, software);
    } catch {
      return null;
    }
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  /** Builds the program for a scene. The old one stays usable until this one is ready. */
  async use(code: string): Promise<boolean> {
    const { gl } = this;
    const program = gl.createProgram();
    if (!program) return false;
    const parts = ([[gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0,1);}'], [gl.FRAGMENT_SHADER, HEAD + code + TAIL]] as const).map(([type, source]) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(program, s);
      return s;
    });
    gl.bindAttribLocation(program, 0, 'p');
    gl.linkProgram(program);
    // Where the browser can compile on the side, wait for it instead of stopping the app.
    const side = gl.getExtension('KHR_parallel_shader_compile');
    if (side) {
      for (let i = 0; i < 400 && !gl.isContextLost() && !gl.getProgramParameter(program, side.COMPLETION_STATUS_KHR); i++) await new Promise((go) => setTimeout(go, 25));
    }
    if (gl.isContextLost()) return false;
    const ok = !!gl.getProgramParameter(program, gl.LINK_STATUS);
    if (!ok) console.log('Scene shader:', gl.getShaderInfoLog(parts[1]) || gl.getProgramInfoLog(program));
    for (const s of parts) gl.deleteShader(s);
    if (!ok) {
      gl.deleteProgram(program);
      return false;
    }
    if (this.program) gl.deleteProgram(this.program);
    this.program = program;
    gl.useProgram(program);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.at = Object.fromEntries(NAMES.map((n) => [n, gl.getUniformLocation(program, n)])) as Uniforms;
    return true;
  }

  /** Everything that stays the same from frame to frame. */
  setLook(look: SceneLook): void {
    const { gl, at } = this;
    if (!at) return;
    const rnd = random(look.seed);
    this.seed = [rnd(), rnd(), rnd(), rnd()];
    gl.uniform4f(at.uSeed, this.seed[0], this.seed[1], this.seed[2], this.seed[3]);
    ([['uBg', look.colors.bg], ['uA', look.colors.accent], ['uB', look.colors.accent2], ['uC', look.colors.spark]] as const).forEach(([n, c]) => gl.uniform3f(at[n], ...linear(c)));
    gl.uniform1f(at.uCap, look.cap);
  }

  /** New size of the picture; only touches the canvas when it changes (that clears and reallocates it). */
  resize(width: number, height: number): void {
    const [w, h] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.gl.viewport(0, 0, w, h);
  }

  draw({ time, gain, view, shift }: Frame): void {
    const { gl, at, canvas } = this;
    if (!at || gl.isContextLost()) return;
    gl.uniform2f(at.uRes, canvas.width, canvas.height);
    gl.uniform2f(at.uView, view[0], view[1]);
    gl.uniform2f(at.uFocus, focus(view), 0.5);
    gl.uniform1f(at.uTime, time);
    gl.uniform1f(at.uGain, gain);
    gl.uniform2f(at.uShift, shift[0], shift[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    this.at = null;
    // Phones allow only a few contexts: give it back now, not when the garbage is collected.
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
