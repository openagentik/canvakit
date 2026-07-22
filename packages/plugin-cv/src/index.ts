/**
 * @canvakit/plugin-cv — the declarative `cv` output-type plugin for the
 * @canvakit/agent engine.
 *
 * Usage:
 *   import { register } from "@canvakit/plugin-cv"
 *   import { generate } from "@canvakit/agent"
 *   register()                                  // adds "cv" to defaultRegistry
 *   await generate("cv", { templatePath, dataPath }, { ctx: { cwd } })
 */

import { defaultRegistry, type PluginSourceRegistry } from "@canvakit/agent"
import { cvPlugin } from "./cv-plugin.js"

export {
  cvPlugin,
  cvInputSchema,
  FETCH_FONT_FACES_EXTRA_KEY,
  type CvInput,
} from "./cv-plugin.js"

/**
 * Register the `cv` plugin into a registry (the shared `defaultRegistry` by
 * default). Idempotent per registry only in the sense that re-registering adds
 * another source that resolves "cv" identically — call once at startup.
 */
export function register(
  registry: PluginSourceRegistry = defaultRegistry
): void {
  registry.registerPlugin(cvPlugin)
}
