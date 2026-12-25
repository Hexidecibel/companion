/**
 * Small still pictures of scenes, for the theme cards: all drawn by one WebGL
 * context that is never on the page and is given back soon after the last one.
 */
import type { SceneId, ThemeSpec } from '../spec';
import { loadScene } from './index';
import { SceneGl } from './gl';
import { SCENE_CAP, type SceneShader } from './look';

/** Twice the size of a card on most phones: sharp enough, about 10 KB each. */
export const STILL = { width: 320, height: 264, keep: 60, rest: 1500, quiet: 180 };
const done = new Map<string, string>();
interface Job { key: string; spec: ThemeSpec & { scene: SceneId }; tell: Set<(url: string) => void> }
const queue = new Map<string, Job>();
let gl: SceneGl | null = null;
/** No WebGL here: cards keep the gradient. */
let never = false;
let running = false;
let resting: ReturnType<typeof setTimeout> | undefined;

const keyOf = (s: ThemeSpec) => JSON.stringify([s.scene, s.seed ?? 0, s.colors]);

export const readyStill = (spec: ThemeSpec): string | null => done.get(keyOf(spec)) ?? null;

/** Calls `tell` once with an address for the picture, or never. The returned function takes the wish back. */
export function requestStill(spec: ThemeSpec, tell: (url: string) => void): () => void {
  if (!spec.scene || never) return () => undefined;
  const key = keyOf(spec);
  const job = queue.get(key) ?? { key, spec: spec as Job['spec'], tell: new Set() };
  job.tell.add(tell);
  queue.set(key, job);
  if (!running) {
    running = true;
    void work();
  }
  return () => {
    job.tell.delete(tell);
    if (!job.tell.size) queue.delete(key);
  };
}

function release(): void {
  gl?.dispose();
  gl = null;
}

let scrolled = -Infinity;
const onScroll = () => { scrolled = performance.now(); };

/** Drawing and reading back stops the page for a moment: never while the cards are moving. */
async function calm(): Promise<void> {
  for (let left = 1; left > 0;) {
    await breathe();
    left = scrolled + STILL.quiet - performance.now();
    if (left > 0) await new Promise((go) => setTimeout(go, left));
  }
}

const breathe = () => new Promise<void>((go) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => go(), { timeout: 200 });
  else setTimeout(go, 16);
});

async function work(): Promise<void> {
  clearTimeout(resting);
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  let shader: SceneShader | null = null;
  let scene: SceneId | null = null;
  try {
    while (queue.size) {
      await calm();
      const jobs = [...queue.values()];
      if (!jobs.length) break;
      // The same scene again needs no new program.
      const job = jobs.find((j) => j.spec.scene === scene) ?? jobs[0];
      if (!gl) {
        const canvas = document.createElement('canvas');
        gl = SceneGl.open(canvas);
        if (!gl) {
          never = true;
          queue.clear();
          return;
        }
        gl.resize(STILL.width, STILL.height);
        scene = null;
      }
      if (scene !== job.spec.scene) {
        scene = job.spec.scene;
        shader = await loadScene(scene);
        if (!shader || !(await gl.use(shader.code))) {
          for (const j of jobs) if (j.spec.scene === scene) queue.delete(j.key);
          scene = null;
          if (gl.lost) release();
          continue;
        }
        continue; // the next round draws, when the cards still stand still
      }
      queue.delete(job.key);
      const { bg, accent, accent2, spark } = job.spec.colors;
      gl.setLook({ id: job.spec.scene, seed: job.spec.seed ?? 0, colors: { bg, accent, accent2, spark }, cap: SCENE_CAP });
      gl.draw({ time: shader!.still, gain: 1, view: [STILL.width, STILL.height], shift: [0, 0] });
      // Asked for in the same task as the drawing: afterwards the picture may be gone. Packed on the side.
      const url = await new Promise<string | null>((go) => gl!.canvas.toBlob((b) => go(b && URL.createObjectURL(b)), 'image/jpeg', 0.82));
      if (!url || gl.lost) {
        release();
        continue;
      }
      done.set(job.key, url);
      if (done.size > STILL.keep) {
        const [oldest, old] = done.entries().next().value!;
        done.delete(oldest);
        URL.revokeObjectURL(old); // a card that still shows it keeps its decoded picture
      }
      job.tell.forEach((f) => f(url));
    }
  } catch (err) {
    console.log('Scene pictures could not be drawn:', err);
    queue.clear();
  } finally {
    running = false;
    document.removeEventListener('scroll', onScroll, { capture: true });
    resting = setTimeout(() => { if (!running) release(); }, STILL.rest);
  }
}
