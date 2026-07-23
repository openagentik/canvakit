/**
 * @canvakit/core — public API.
 *
 * Template + data-source open standard: a file with `template: true`
 * frontmatter declares named data sources (tool / static / file /
 * query); the resolver fetches each in parallel; the render engine
 * (Mustache by default, pluggable) consumes a merged context.
 *
 * The spec lives at `/CANVAKIT.md` next to this package and is served
 * at canvakit.sh/spec. Core has no React, no DOM, no designkit
 * dependency — optional designkit integration lives in
 * `@canvakit/designkit`.
 */

// ── Spec types ──────────────────────────────────────────────────────
export {
  sourceSchema,
  templateFrontmatterSchema,
  MEDIA,
  type Medium,
  type PageSpec,
  type ContextMeta,
  type Source,
  type SourceStatus,
  type Engine,
  type FileSource,
  type ImportSpec,
  type IntegrationSource,
  type ParsedTemplate,
  type QueryFilesSource,
  type QuerySource,
  type RefreshPolicy,
  type RenderResult,
  type StaticSource,
  type TemplateFrontmatter,
  type ToolSource,
  type ValidatedFrontmatter,
} from "./spec.js"

// ── Filesystem adapter ──────────────────────────────────────────────
export {
  readText,
  type FilesystemEntry,
  type FilesystemLike,
} from "./filesystem.js"

// ── Frontmatter parsing ─────────────────────────────────────────────
export {
  parseTemplate,
  refreshEveryToMs,
  type ParseTemplateResult,
} from "./frontmatter.js"

// ── Template body analysis (sidecar) ────────────────────────────────
export { extractTopLevelReferences } from "./template-analysis.js"

// ── Data-source resolution ──────────────────────────────────────────
export {
  parseSourcesFrontmatter,
  resolveSource,
  resolveSources,
  type ResolveContext,
} from "./sources.js"

// ── Tool registry ───────────────────────────────────────────────────
export {
  _clearToolRegistry,
  createToolRegistry,
  getDefaultToolRegistry,
  invokeTool,
  listRegisteredTools,
  registerTool,
  resolveToolRef,
  ToolRegistry,
  unregisterTool,
  type ToolContext,
  type ToolResolver,
} from "./registry.js"

// ── Render pipeline ─────────────────────────────────────────────────
export {
  render,
  type ContextExtension,
  type ContextExtensionInput,
  type ContextExtensionOutput,
  type ParsedRenderResult,
  type RenderInput,
} from "./render.js"

// ── Default engine + safe JSON helper ───────────────────────────────
export { mustacheEngine } from "./engines/mustache.js"
export { safeJsonForScriptEmbed } from "./safe-json.js"

// ── Format parsers (exposed so consumers can parse ad-hoc) ──────────
export {
  extensionOf,
  parseByExtension,
  parseCsv,
  parseJson,
  parseMd,
  parseText,
  parseTsv,
  parseYaml,
  resolveWikilinks,
  collectAnchorSlugs,
  slugify,
  type CsvDoc,
  type MarkdownDoc,
  type ParsedFormat,
  type ResolveWikilinksOptions,
  type TextDoc,
} from "./formats/index.js"

// ── Query resolver result shape (handy for consumers) ───────────────
export type { QueryResultEntry } from "./resolvers/query.js"
