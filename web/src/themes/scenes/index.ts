/** The scenes. Each is a file of its own, loaded when a theme uses it. */
import { loadPart } from '../../utils/loadPart';
import type { SceneId } from '../spec';
import type { SceneShader } from './look';

const LOAD: Partial<Record<SceneId, () => Promise<{ default: SceneShader }>>> = {
  blackhole: () => import('./blackhole'),
  borealis: () => import('./borealis'),
  chrome: () => import('./chrome'),
  neonrain: () => import('./neonrain'),
  deepsea: () => import('./deepsea'),
  holo: () => import('./holo'),
};

export const loadScene = async (id: SceneId): Promise<SceneShader | null> => {
  const load = LOAD[id];
  return load ? (await loadPart(load)).default : null;
};
