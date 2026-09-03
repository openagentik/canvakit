/**
 * @canvakit/plugin-legal — the declarative `legal` output-type plugin for the
 * @canvakit/agent engine.
 *
 * Usage:
 *   import { register } from "@canvakit/plugin-legal"
 *   import { generate } from "@canvakit/agent"
 *   register()                                  // adds "legal" to defaultRegistry
 *   await generate("legal", { title, caseReference, parts }, { ctx: { cwd } })
 */

import { defaultRegistry, type PluginSourceRegistry } from "@canvakit/agent"
import { legalPlugin } from "./legal-plugin.js"

export {
  legalPlugin,
  legalInputSchema,
  legalMarkdownInputSchema,
  buildHtml,
  FETCH_FONT_FACES_EXTRA_KEY,
  type LegalInput,
  type LegalMarkdownInput,
} from "./legal-plugin.js"
export { parseMarkdownToLegalInput } from "./markdown-parser.js"

export function register(
  registry: PluginSourceRegistry = defaultRegistry
): void {
  registry.registerPlugin(legalPlugin)
}
