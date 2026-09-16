/**
 * @canvakit/plugin-template-document — the declarative `template_document`
 * output-type plugin for the @canvakit/agent engine.
 *
 * Usage:
 *   import { register } from "@canvakit/plugin-template-document"
 *   import { generate } from "@canvakit/agent"
 *   register()                                  // adds "template_document" to defaultRegistry
 *   await generate("template_document", { title, sections }, { ctx: { cwd } })
 */

import { defaultRegistry, type PluginSourceRegistry } from "@canvakit/agent"
import { templateDocumentPlugin } from "./template-document-plugin.js"

export {
  blankFieldSchema,
  checkboxGroupFieldSchema,
  tableFieldSchema,
  hintFieldSchema,
  imagePlaceholderFieldSchema,
  fieldSchema,
  fieldValuePatchSchema,
  sectionSchema,
  templateDocumentInputSchema,
  type Field,
  type FieldValuePatch,
  type Section,
  type TemplateDocumentInput,
} from "./field-schema.js"

export {
  templateDocumentPlugin,
  buildHtml,
  buildExportInput,
} from "./template-document-plugin.js"

export {
  registerAppTemplateDocuments,
  getTemplateDocumentsForApp,
  getTemplateDocumentForApp,
  getRegisteredTemplateDocumentApps,
  type TemplateDocumentCatalogEntry,
  type AppTemplateDocumentConfig,
} from "./catalog.js"

/**
 * Register the `template_document` plugin into a registry (the shared
 * `defaultRegistry` by default). Idempotent per registry only in the sense
 * that re-registering adds another source that resolves "template_document"
 * identically — call once at startup.
 */
export function register(
  registry: PluginSourceRegistry = defaultRegistry
): void {
  registry.registerPlugin(templateDocumentPlugin)
}
