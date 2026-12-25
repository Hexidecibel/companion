/**
 * The door to the scenes for the rest of the app. Tiny, because it is in the
 * main bundle; the layer itself is loaded with the first theme that has a scene.
 */
import { loadPart } from '../utils/loadPart';
import type { FlairId } from './compile';
import { checkLastStart, sceneRunning, sceneSafe, scenesPaused, sceneStarting, unpause } from './sceneGuard';
import type { SceneLayer } from './scenes/layer';
import type { SceneLook } from './scenes/look';

let layer: SceneLayer | null = null;
let wish: { look: SceneLook | null; flair: FlairId } = { look: null, flair: 'full' };
let covered = false;
let working = false;

/** Shows the scene of a theme, or none. The last call wins. */
export async function showScene(look: SceneLook | null, flair: FlairId): Promise<void> {
  wish = { look, flair };
  if (!look && !layer) return sceneSafe();
  if (look) await checkLastStart();
  if (!layer && !scenesPaused()) {
    try {
      const made = await loadPart(() => import('./scenes/layer'));
      if (!layer) {
        layer = new made.SceneLayer();
        layer.onStart = (up) => (up ? sceneRunning() : sceneSafe());
        layer.cover(covered);
        layer.setWorking(working);
        if (import.meta.env.DEV) (window as any).__scene = layer;
      }
    } catch (err) {
      console.log('Scenes could not be loaded:', err); // the theme's still gradient stays
      return;
    }
  }
  if (wish.look && !scenesPaused()) {
    sceneStarting();
    layer?.show(wish.look, wish.flair);
  } else {
    layer?.show(null, wish.flair);
    sceneSafe();
  }
}

/** After a crash the user wants them back. */
export function resumeScenes(): void {
  unpause();
  void showScene(wish.look, wish.flair);
}

/** The gallery lies over the whole app. */
export function coverScene(on: boolean): void {
  covered = on;
  layer?.cover(on);
}

/** All that the picture knows about sessions: how many work, and that one of them finished its turn. */
export function sceneMood(isWorking: boolean, finished: boolean): void {
  working = isWorking;
  layer?.setWorking(isWorking);
  if (finished) layer?.turnEnded();
}
