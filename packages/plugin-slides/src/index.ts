import { defaultRegistry, type PluginSourceRegistry } from "@canvakit/agent"
import { slidesPlugin } from "./slides-plugin.js"

export {
  slidesPlugin,
  slidesInputSchema,
  FETCH_FONT_FACES_EXTRA_KEY,
  type SlidesInput,
} from "./slides-plugin.js"

export function register(
  registry: PluginSourceRegistry = defaultRegistry
): void {
  registry.registerPlugin(slidesPlugin)
}
