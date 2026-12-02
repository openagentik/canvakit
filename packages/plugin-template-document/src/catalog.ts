/**
 * App-agnostic catalog registry for `template_document` entries: a
 * Map<string, Config> with register + getters and lowercased app-name keys.
 *
 * Lives in the package that owns the schema it catalogs, so a host never has
 * to depend on anything above this plugin to register its entries.
 */

import type { TemplateDocumentInput } from "./field-schema.js"

export interface TemplateDocumentCatalogEntry {
  id: string
  title: string
  description?: string
  document: TemplateDocumentInput
}

export interface AppTemplateDocumentConfig {
  entries: Record<string, TemplateDocumentCatalogEntry>
}

const catalogRegistry = new Map<string, AppTemplateDocumentConfig>()

export function registerAppTemplateDocuments(
  appName: string,
  config: AppTemplateDocumentConfig
): void {
  catalogRegistry.set(appName.toLowerCase(), config)
}

export function getTemplateDocumentsForApp(
  appName: string
): Record<string, TemplateDocumentCatalogEntry> {
  return catalogRegistry.get(appName.toLowerCase())?.entries ?? {}
}

export function getTemplateDocumentForApp(
  id: string,
  appName: string
): TemplateDocumentCatalogEntry | undefined {
  return catalogRegistry.get(appName.toLowerCase())?.entries[id]
}

export function getRegisteredTemplateDocumentApps(): string[] {
  return Array.from(catalogRegistry.keys())
}
