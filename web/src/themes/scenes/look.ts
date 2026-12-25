import type { SceneId } from '../spec';

/** The brightest any colour channel of a scene can be. The shader clamps to it, the compiler checks the text against it. */
export const SCENE_CAP = 0.86;

/** What a scene is drawn from: made by the compiler, so the limit the text was checked against and the picture belong together. */
export interface SceneLook {
  id: SceneId;
  seed: number;
  /** #rrggbb */
  colors: { bg: string; accent: string; accent2: string; spark: string };
  /** No colour channel of any pixel passes this share of full brightness (0 to 1). The shader clamps to it. */
  cap: number;
}

/** One scene: the body of a WebGL1 fragment shader that defines `vec3 scene(vec2 frag)` in linear light (common.ts has the rest). */
export interface SceneShader {
  code: string;
  /** Seconds: the moment shown when nothing may move, on the cards and as the first frame. */
  still: number;
  /** Follows scrolling, and tilting where the device allows it without asking. */
  shifts?: boolean;
}
