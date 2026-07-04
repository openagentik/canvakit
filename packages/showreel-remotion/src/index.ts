/**
 * @canvakit/showreel-remotion — public barrel.
 *
 * Installs Remotion as a pluggable `VisualRenderer` for `@canvakit/showreel`
 * (see `../showreel/src/renderer/index.ts`), backed by
 * `@agstudio/render-core`.
 */

export { remotionVisualRenderer } from "./renderer.js"
export type { RemotionVisualRendererConfig } from "./renderer.js"

export { resolveShowreelRemotionEntry } from "./resolve-entry.js"

export { ShowreelScene } from "./remotion/ShowreelScene.js"
export {
  SHOWREEL_SCENE_FPS,
  calculateShowreelSceneDuration,
  showreelSceneSchema,
} from "./remotion/ShowreelScene.schema.js"
export type { ShowreelSceneProps } from "./remotion/ShowreelScene.schema.js"
