/**
 * @canvakit/showreel — scene templates: a scene IS a canvakit-core canva.
 */

export {
  builtinSceneSource,
  createDefaultSceneTemplateRegistry,
  defaultSceneTemplateRegistry,
  resolveSceneTemplate,
  SceneTemplateRegistry,
  type SceneData,
  type SceneMotionSpec,
  type SceneTemplate,
  type SceneTemplateContext,
  type SceneTemplateEntry,
  type SceneTemplateLister,
  type SceneTemplateResolver,
  type SceneTemplateSource,
} from "./registry.js"

// Builtin canva source access — for the future `scene init` (Rang 6) to
// copy a builtin `.md` into the workspace.
export { BUILTIN_SCENES, type BuiltinScene } from "./builtin-scenes.generated.js"

export { renderCanva } from "./render-canva.js"
