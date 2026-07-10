/**
 * Canvakit spec types.
 *
 * These mirror the `CANVAKIT.md` spec one-to-one. Field meaning, default
 * values, and precedence rules live in the spec; this file is the
 * TypeScript projection.
 *
 * Backward-compat note: `Source` includes the legacy `integration`
 * and `queryFiles` shapes so templates authored against Guilde's
 * pre-extraction format still parse. Both are rewritten to their v1
 * equivalents at parse time and removed in v2 (target: 2026-Q4).
 */

import { z } from "zod"

// ── Data sources ────────────────────────────────────────────────────

/**
 * Primitive — invoke a tool by name with JSON params. The portable
 * binding: any runtime that can resolve tool names can satisfy this.
 *
 * `ref` resolves in three styles (see spec §Data source kinds):
 *   - flat id           — "searchFlights"
 *   - namespaced wildcard — "stripe.mrr"          (resolver "stripe.*")
 *   - MCP-qualified     — "mcp://server/toolName"
 */
export interface ToolSource {
  kind: "tool"
  ref: string
  params?: Record<string, unknown>
}

/** Primitive — literal pass-through. */
export interface StaticSource {
  kind: "static"
  value: unknown
}

/**
 * Shorthand for `tool` + `readFile`. The resolver parses content by
 * extension into a shape defined by the format contract (see §Format
 * contract).
 *
 * `workspace` (optional) names a sibling filesystem to read from
 * instead of the default render filesystem — see the doc comment on
 * `QuerySource.workspace` for the resolution + permission semantics.
 */
export interface FileSource {
  kind: "file"
  path: string
  workspace?: string
}

/**
 * Shorthand for `tool` + `query`. Fetches a set of files matching one
 * or more globs, parses each by the format contract, filters / sorts /
 * projects on the parsed shape.
 *
 * `include` accepts a string (single pattern or bare directory path),
 * an array of strings, or an object for future extension. A bare
 * directory path (no glob character) is interpreted as
 * `<dir>/**\/*.md` for back-compat with Guilde's markdown-only
 * `queryFiles` — emits a `console.warn` so authors migrate to explicit
 * globs.
 *
 * `workspace` (optional) routes the file read through a sibling
 * workspace's filesystem instead of the canvas's default scope.
 * Names a workspace slug or id — runtime resolution is delegated to
 * the host's `ResolveContext.workspaceResolver`. Omit to read from
 * the canvas's pinned workspace (which already composites in
 * `/.guilde`, `/.organization`, …). Hosts that don't supply a
 * `workspaceResolver` MUST surface the data source as
 * `status: "error"` so authors don't silently get stale data from
 * the default scope.
 */
export interface QuerySource {
  kind: "query"
  include: string | ReadonlyArray<string>
  where?: Record<string, unknown>
  sort?: string
  limit?: number
  fields?: ReadonlyArray<string>
  workspace?: string
}

/** @deprecated v2 (2026-Q4) — use `{ kind: "tool", ref: "<namespace>.<name>" }`. */
export interface IntegrationSource {
  kind: "integration"
  ref: string
  params?: Record<string, unknown>
}

/** @deprecated v2 (2026-Q4) — use `{ kind: "query", include }`. */
export interface QueryFilesSource {
  kind: "queryFiles"
  path: string
  where?: Record<string, unknown>
  sort?: string
  limit?: number
  fields?: ReadonlyArray<string>
  workspace?: string
}

export type Source =
  | ToolSource
  | StaticSource
  | FileSource
  | QuerySource
  // Legacy shapes — parsed, rewritten at parse time to the v1 shapes above.
  | IntegrationSource
  | QueryFilesSource

// ── Imports (composable canvases) ───────────────────────────────────

/**
 * Declare a nested canvas that renders in isolation and whose rendered
 * body is exposed under `{{{imports.<name>}}}` in the parent's
 * context.
 *
 * The imported template sees its own sources, its own variables,
 * its own designkit application, its own `_data` rehydration payload.
 * It inherits the parent's filesystem, tool registry, and render
 * extensions (so designkit tokens + CSS prelude propagate), but NOT
 * the parent's variables or resolved sources — imports don't leak
 * scope.
 *
 * Cycles are rejected with a warning (the import renders as "").
 * Depth is capped (see `MAX_IMPORT_DEPTH` in render.ts).
 */
export interface ImportSpec {
  /** Path (filesystem-relative) to the imported canvakit template. */
  template: string
  /** Caller overrides for the imported template's `variables` defaults. */
  variables?: Record<string, unknown>
}

// ── Source status report ────────────────────────────────────────────

/**
 * Per-source resolution report. Surfaced on every `render()` call so
 * callers can show "why did this value come back empty?" without
 * reading logs.
 */
export type SourceStatus =
  | { status: "ok"; sampleKeys?: ReadonlyArray<string>; count?: number }
  | { status: "missing"; reason: string }
  | { status: "error"; reason: string }

// ── Output medium (geometry / export target) ───────────────────────

/**
 * The intended OUTPUT MEDIUM of a canvas — a design constraint, not a
 * post-hoc format. It shapes how the canvas is authored (page geometry,
 * type scale, whether it scrolls or paginates) AND the export defaults
 * (artifact format + page). Declared once, honoured by both the author
 * and the exporter.
 *
 *   - "web"          (default): responsive, scrollable, interactive. Lives
 *                    in-app; exports as `html` / `html-zip`.
 *   - "document":    paginated print — reports, letters, invoices. A4/Letter
 *                    portrait, print margins, page breaks. Exports as a PDF.
 *   - "presentation": landscape slides (16:9) — one idea per slide, large
 *                    type, a page break per slide. Exports as a PDF (slides).
 *   - "image":       a single fixed-dimension frame — social cards, posters,
 *                    OG images. Exports as a PNG.
 *
 * Orthogonal to `design` (a designkit = palette / tokens / theme); `medium`
 * is geometry / output. They compose (`document` + a `corporate` design).
 * Default is "web".
 */
export type Medium = "web" | "document" | "presentation" | "image"

/** The set of valid media, in declaration order. */
export const MEDIA = ["web", "document", "presentation", "image"] as const

/**
 * Page setup for the print / image media — geometry plus document "chrome"
 * (cover, running header / footer, page numbers). `medium` sets sensible
 * defaults; `page` tunes them. All fields optional.
 *
 * Geometry (honoured by the base headless-Chrome renderer):
 *   - size:        `"A4"` | `"Letter"` (paper) · `"16:9"` | `"4:3"` | `"1:1"`
 *                  (slide aspect) · `"<W>x<H>"` pixels (e.g. `"1080x1080"`,
 *                  `"1200x630"`) · any raw CSS `@page size` value. Default per
 *                  medium (document → A4, presentation → 16:9, image →
 *                  1080x1080).
 *   - orientation: `"portrait"` | `"landscape"`. Default per medium.
 *   - margin:      CSS margin for the printed page (e.g. `"18mm"`, `"0"`).
 *                  Default per medium (document → 18mm, presentation → 0).
 *   - cover:       `true` ⇒ the first page is full-bleed (`@page :first {
 *                  margin: 0 }`) so a branded cover `<section>` fills it.
 *                  Works on the base renderer.
 *
 * Document chrome (running header / footer / page numbers) — these compile to
 * CSS Paged-Media `@page` margin boxes (`@top-center`, `@bottom-right`,
 * `counter(page)`/`counter(pages)`). **Headless Chrome's CLI `--print-to-pdf`
 * does NOT implement margin boxes**, so they require a *paged renderer*
 * (Paged.js injected, or CDP `printToPDF` header/footer). The exporter emits
 * the correct CSS regardless (forward-compatible) and warns when the active
 * renderer can't execute it.
 *   - header:      running header content. String → the left slot; object →
 *                  explicit `{left,center,right}` slots.
 *   - footer:      running footer content. String → the center slot (the
 *                  document default); object → explicit slots.
 *   - pageNumbers: `true` ⇒ "current / total" in the right slot
 *                  (`counter(page) " / " counter(pages)`).
 */
export type HeaderFooterSpec =
  | string
  | { left?: string; center?: string; right?: string }

export interface PageSpec {
  size?: string
  orientation?: "portrait" | "landscape"
  margin?: string
  cover?: boolean
  header?: HeaderFooterSpec
  footer?: HeaderFooterSpec
  pageNumbers?: boolean
}

// ── Template frontmatter ────────────────────────────────────────────

/**
 * `refreshEvery` is declarative — the template asks to be refreshed;
 * runtimes honor opportunistically. Values:
 *   - "manual"         (default): never auto-refresh
 *   - duration string:  "60s" | "5m" | "1h" | … — timer-driven refresh
 *   - "on-tool-change":  re-render when a `kind: tool` source's input
 *                        invalidates (agent runtimes with tool tracking)
 */
export type RefreshPolicy =
  | "manual"
  | "on-tool-change"
  | `${number}${"s" | "m" | "h"}`

/**
 * Parsed, validated template frontmatter. Extra keys pass through
 * (`.loose()`) so non-spec fields don't break round-trips.
 */
export interface TemplateFrontmatter {
  template: true
  name?: string
  version?: string
  description?: string
  author?: string
  renderer?: string
  design?: string
  /** Intended output medium — shapes authoring + export defaults. Default "web". */
  medium?: Medium
  /** Page-geometry override for the print / image media (see {@link PageSpec}). */
  page?: PageSpec
  refreshEvery?: RefreshPolicy
  variables?: Record<string, unknown>
  sources?: Record<string, Source>
  imports?: Record<string, ImportSpec>
  // Anything else the author put in frontmatter — preserved.
  [extra: string]: unknown
}

/** A loaded + parsed template, ready to hand to `render()`. */
export interface ParsedTemplate {
  /** Original path (relative to the filesystem adapter) — purely informational. */
  path?: string
  frontmatter: TemplateFrontmatter
  body: string
}

// ── Render I/O ──────────────────────────────────────────────────────

/**
 * Context roots the merge step exposes in addition to the resolved
 * data sources (which are spread at the top level).
 */
export interface ContextMeta {
  renderedAt: string
  templatePath?: string
  renderedFrom?: string
  instanceSlug?: string
}

/** The render engine's contract — one function, no classes, no React. */
export type Engine = (
  body: string,
  context: Record<string, unknown>
) => Promise<string>

/**
 * Pure render result. Side effects (fs writes, provider pushes,
 * artifact registration) are the caller's responsibility — keep
 * `render()` a function of its inputs.
 */
export interface RenderResult {
  body: string
  statuses: Record<string, SourceStatus>
  meta: ContextMeta
}

// ── Zod schemas (runtime validation) ────────────────────────────────

const toolSourceSchema = z
  .object({
    kind: z.literal("tool"),
    ref: z.string().min(1),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .loose()

const staticSourceSchema = z
  .object({
    kind: z.literal("static"),
    value: z.unknown(),
  })
  .loose()

const fileSourceSchema = z
  .object({
    kind: z.literal("file"),
    path: z.string().min(1),
    workspace: z.string().min(1).optional(),
  })
  .loose()

const queryIncludeSchema = z.union([
  z.string().min(1),
  z.array(z.string().min(1)).min(1),
])

const querySourceSchema = z
  .object({
    kind: z.literal("query"),
    include: queryIncludeSchema,
    where: z.record(z.string(), z.unknown()).optional(),
    sort: z.string().optional(),
    limit: z.number().int().positive().optional(),
    fields: z.array(z.string()).optional(),
    workspace: z.string().min(1).optional(),
  })
  .loose()

// Legacy
const integrationSourceSchema = z
  .object({
    kind: z.literal("integration"),
    ref: z.string().min(1),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .loose()

const queryFilesSourceSchema = z
  .object({
    kind: z.literal("queryFiles"),
    path: z.string().min(1),
    where: z.record(z.string(), z.unknown()).optional(),
    sort: z.string().optional(),
    limit: z.number().int().positive().optional(),
    fields: z.array(z.string()).optional(),
    workspace: z.string().min(1).optional(),
  })
  .loose()

export const sourceSchema = z.discriminatedUnion("kind", [
  toolSourceSchema,
  staticSourceSchema,
  fileSourceSchema,
  querySourceSchema,
  integrationSourceSchema,
  queryFilesSourceSchema,
])

// `refreshEvery` is a string at the YAML layer; parse into one of the
// documented forms. Anything else falls back to `manual` with a warn
// (handled in frontmatter.ts — the schema stays loose here).
const refreshPolicySchema = z.string()

const importSpecSchema = z
  .object({
    template: z.string().min(1),
    variables: z.record(z.string(), z.unknown()).optional(),
  })
  .loose()

const mediumSchema = z.enum(MEDIA)

const headerFooterSchema = z.union([
  z.string(),
  z
    .object({
      left: z.string().optional(),
      center: z.string().optional(),
      right: z.string().optional(),
    })
    .loose(),
])

const pageSpecSchema = z
  .object({
    size: z.string().min(1).optional(),
    orientation: z.enum(["portrait", "landscape"]).optional(),
    margin: z.string().min(1).optional(),
    cover: z.boolean().optional(),
    header: headerFooterSchema.optional(),
    footer: headerFooterSchema.optional(),
    pageNumbers: z.boolean().optional(),
  })
  .loose()

export const templateFrontmatterSchema = z
  .object({
    template: z.literal(true),
    name: z.string().optional(),
    version: z.string().optional(),
    description: z.string().optional(),
    author: z.string().optional(),
    renderer: z.string().optional(),
    design: z.string().optional(),
    medium: mediumSchema.optional(),
    page: pageSpecSchema.optional(),
    refreshEvery: refreshPolicySchema.optional(),
    variables: z.record(z.string(), z.unknown()).optional(),
    sources: z.record(z.string(), sourceSchema).optional(),
    imports: z.record(z.string(), importSpecSchema).optional(),
  })
  .loose()

export type ValidatedFrontmatter = z.infer<typeof templateFrontmatterSchema>
