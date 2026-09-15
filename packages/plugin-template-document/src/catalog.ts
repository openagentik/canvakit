/**
 * App-agnostic catalog registry for `template_document` entries — mirrors
 * `@simone/core`'s `plan-registry.ts` shape (Map<string, Config>, register +
 * getters, lowercased app-name keys).
 *
 * Lives HERE (in the canvakit plugin package), not in `@agstudio/core`: the
 * catalog is owned by the package that owns the schema it catalogs. Forcing
 * `@agstudio/core` — the dependency floor for the whole vertical stack — to
 * pull in a canvakit package for a Simone-only capability would be the wrong
 * direction. No vertical-architecture rule is violated either way: this
 * package is neither `@agstudio/*` nor `@<app>/core`.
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
