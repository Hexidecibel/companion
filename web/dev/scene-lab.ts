/**
 * Development page: frames of a scene as drawn, without the app. docs/themes.md.
 *   ?theme=borealis&times=0,2,5&seeds=7,8&size=390x844&scale=1   frames side by side, one row per seed
 *   ?theme=borealis&live                                         moving, fills the window
 * `window.lab` lets a script draw and read pixels.
 */
import { compileTheme } from '../src/themes/compile';
import { PRESETS } from '../src/themes/presets';
import { loadScene } from '../src/themes/scenes';
import { SceneGl } from '../src/themes/scenes/gl';
import { themeFromSeed } from '../src/themes/endless';

const q = new URLSearchParams(location.search);
const list = (k: string, d: string) => (q.get(k) ?? d).split(',').map(Number);
const base = q.has('endless') ? themeFromSeed(Number(q.get('endless'))) : PRESETS.find((p) => p.id === (q.get('theme') ?? 'borealis'))!;
const spec = { ...base, scene: (q.get('scene') as typeof base.scene) ?? base.scene };

void (async () => {
  const canvas = document.createElement('canvas');
  const gl = SceneGl.open(canvas)!;
  const shader = (await loadScene(spec.scene!))!;
  if (!(await gl.use(shader.code))) throw new Error('the shader does not compile');
  const draw = (seed: number, time: number, view: [number, number], scale: number, gain = 1, shift: [number, number] = [0, 0]) => {
    gl.setLook(compileTheme({ ...spec, seed }).scene!);
    gl.resize(view[0] * scale, view[1] * scale);
    gl.draw({ time, gain, view, shift });
  };
  const pixels = () => {
    const g = canvas.getContext('webgl')!;
    const out = new Uint8Array(canvas.width * canvas.height * 4);
    g.readPixels(0, 0, canvas.width, canvas.height, g.RGBA, g.UNSIGNED_BYTE, out);
    return out;
  };
  Object.assign(window, { lab: { draw, pixels, canvas, still: shader.still, seed: spec.seed ?? 1 } });
  if (q.has('live')) {
    canvas.style.cssText = 'width:100vw;height:100vh';
    document.body.append(canvas);
    const loop = (t: number) => { draw(spec.seed ?? 1, t / 1000, [innerWidth, innerHeight], 0.5); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    return;
  }
  const [w, h] = (q.get('size') ?? '390x844').split('x').map(Number);
  const scale = Number(q.get('scale') ?? 1);
  for (const seed of list('seeds', String(spec.seed ?? 1))) {
    const row = document.body.appendChild(document.createElement('div'));
    row.className = 'row';
    for (const time of list('times', '0,2,5,10,20')) {
      draw(seed, time, [w, h], scale, Number(q.get('gain') ?? 1), [Number(q.get('tilt') ?? 0), Number(q.get('scroll') ?? 0) * time]);
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d')!.drawImage(canvas, 0, 0);
      copy.style.width = `${w * Number(q.get('zoom') ?? 0.6)}px`;
      const f = row.appendChild(document.createElement('figure'));
      f.append(copy, Object.assign(document.createElement('figcaption'), { textContent: `seed ${seed}, ${time} s` }));
    }
  }
  document.body.dataset.ready = '';
})();
