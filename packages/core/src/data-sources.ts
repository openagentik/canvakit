/**
 * Data-source orchestration.
 *
 * `resolveDataSources` takes a validated `dataSources` map, runs every
 * entry through its resolver in parallel, and returns:
 *   - `values`: the raw resolved data, keyed by source name — this is
 *     what the render pipeline spreads into the Mustache context
 *   - `statuses`: per-source `{ ok | missing | error }` report
 *
 * One broken source degrades its own key (value becomes `null`, status
 * captures the reason). Never throws. Render completes even if several
 * sources fail.
 *
 * `parseDataSourcesFrontmatter` is defensive — it consumes `unknown`
 * (YAML is untyped), narrows via Zod, and rewrites legacy shapes
 * (`kind: integration` → `kind: tool`; `kind: queryFiles` →
 * `kind: query`). Legacy forms are accepted in v1 with `console.warn`
 * and removed in v2 (target 2026-Q4).
 */

import { resolveFile } from "./resolvers/file.js"
import { resolveQuery } from "./resolvers/query.js"
import { resolveStatic } from "./resolvers/static.js"
import { resolveTool } from "./resolvers/tool.js"
import type { FilesystemLike } from "./filesystem.js"
import type { ToolContext, ToolRegistry } from "./registry.js"
import {
  dataSourceSchema,
  type DataSource,
  type DataSourceStatus,
  type FileSource,
  type QuerySource,
  type StaticSource,
  type ToolSource,
} from "./spec.js"

// ── Resolution ──────────────────────────────────────────────────────

export interface ResolveContext {
  fs: FilesystemLike
  /** Forwarded verbatim to tool resolvers. */
  tool: ToolContext
  /**
   * Per-call tool registry. When set, `kind: tool` resolution goes
   * through this registry; otherwise we fall back to the module-level
   * default singleton. Server contexts that take user-supplied tools
   * MUST pass a fresh registry per call to avoid concurrent requests
   * clobbering each other.
   */
  toolRegistry?: ToolRegistry
}

export async function resolveDataSource(
  source: DataSource,
  ctx: ResolveContext
): Promise<{ value: unknown; status: DataSourceStatus }> {
  try {
    // Rewrite in case a caller invokes resolveDataSource directly with
    // a legacy-shaped source — belt-and-suspenders; the parser already
    // normalises frontmatter-declared sources at parse time.
    const v1 = normalizeToV1(source)
    const value = await dispatchV1(v1, ctx)
    if (value === null || value === undefined) {
      return {
        value: null,
        status: { status: "missing", reason: describeMissing(v1) },
      }
    }
    return { value, status: { status: "ok", ...describeOk(value) } }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return { value: null, status: { status: "error", reason } }
  }
}

/**
 * Resolve a whole `dataSources` map in parallel. Returns both the
 * values (spread into the Mustache context) and the per-source status
 * report (surfaced by the render result).
 */
export async function resolveDataSources(
  sources: Record<string, DataSource> | undefined,
  ctx: ResolveContext
): Promise<{
  values: Record<string, unknown>
  statuses: Record<string, DataSourceStatus>
}> {
  if (!sources) return { values: {}, statuses: {} }
  const entries = await Promise.all(
    Object.entries(sources).map(async ([key, source]) => {
      const { value, status } = await resolveDataSource(source, ctx)
      return [key, value, status] as const
    })
  )
  const values: Record<string, unknown> = {}
  const statuses: Record<string, DataSourceStatus> = {}
  for (const [key, value, status] of entries) {
    values[key] = value
    statuses[key] = status
  }
  return { values, statuses }
}

// ── Legacy → v1 rewrite ─────────────────────────────────────────────
//
// The rewrite happens at PARSE time (here in parseDataSourcesFrontmatter
// below) so the frontmatter stored on the parsed template already
// carries v1 shapes — tools that inspect a template (the gallery, the
// validate command, observability) see the normalised form. Runtime
// resolution only needs to handle v1 kinds.
//
// Deleting the rewrite in v2 is a one-line change: drop the two
// `if (source.kind === ...)` branches in `normalizeToV1`.

type V1Source = ToolSource | StaticSource | FileSource | QuerySource

function normalizeToV1(source: DataSource): V1Source {
  if (source.kind === "integration") {
    if (!warnedIntegration.has(source.ref)) {
      console.warn(
        `[canvakit] kind: integration is deprecated (target removal: v2, 2026-Q4). Use kind: tool with a namespaced ref instead — ref="${source.ref}" is already a fine match for registerTool("<prefix>.*", ...).`
      )
      warnedIntegration.add(source.ref)
    }
    return { kind: "tool", ref: source.ref, params: source.params }
  }
  if (source.kind === "queryFiles") {
    const bare = /[*?[{]/.test(source.path) === false
    if (bare && !warnedQueryFiles.has(source.path)) {
      console.warn(
        `[canvakit] kind: queryFiles with a bare directory path is deprecated. Use kind: query with an explicit glob — rewriting "${source.path}" → "${source.path}/**/*.md" for now (removed v2, 2026-Q4).`
      )
      warnedQueryFiles.add(source.path)
    }
    const include = bare
      ? `${stripTrailingSlash(source.path)}/**/*.md`
      : source.path
    return {
      kind: "query",
      include,
      where: source.where,
      sort: source.sort,
      limit: source.limit,
      fields: source.fields,
    }
  }
  return source
}

const warnedIntegration = new Set<string>()
const warnedQueryFiles = new Set<string>()

function stripTrailingSlash(p: string): string {
  return p.endsWith("/") ? p.slice(0, -1) : p
}

// ── Dispatcher ──────────────────────────────────────────────────────

async function dispatchV1(
  source: V1Source,
  ctx: ResolveContext
): Promise<unknown> {
  switch (source.kind) {
    case "tool":
      return resolveTool(source, ctx.tool, ctx.toolRegistry)
    case "static":
      return resolveStatic(source)
    case "file":
      return resolveFile(source, ctx.fs)
    case "query":
      return resolveQuery(source, ctx.fs)
  }
}

// ── Status descriptions ─────────────────────────────────────────────

function describeMissing(source: V1Source): string {
  switch (source.kind) {
    case "tool":
      return `tool "${source.ref}" returned null/undefined, or no resolver registered for the ref`
    case "static":
      return "static value was null/undefined"
    case "file":
      return `file not found or unreadable: ${source.path}`
    case "query":
      return `no files matched include pattern(s): ${
        Array.isArray(source.include)
          ? source.include.join(", ")
          : source.include
      }`
  }
}

function describeOk(value: unknown): { sampleKeys?: string[]; count?: number } {
  if (Array.isArray(value)) return { count: value.length }
  if (value && typeof value === "object") {
    return { sampleKeys: Object.keys(value as object).slice(0, 6) }
  }
  return {}
}

// ── Frontmatter narrowing + legacy rewrites ─────────────────────────

/**
 * Minimal runtime validator — frontmatter is YAML so the caller hands
 * us `unknown`. Narrows + drops unrecognised entries with a warning
 * instead of crashing the render.
 */
export function parseDataSourcesFrontmatter(
  raw: unknown
): Record<string, DataSource> | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const out: Record<string, DataSource> = {}
  for (const [key, rawSource] of Object.entries(
    raw as Record<string, unknown>
  )) {
    const parsed = dataSourceSchema.safeParse(rawSource)
    if (!parsed.success) {
      console.warn(
        `[canvakit] dropping malformed data source "${key}":`,
        parsed.error.issues
          .map(i => `${i.path.join(".")}: ${i.message}`)
          .join("; ")
      )
      continue
    }
    // Normalise legacy shapes at parse time so template inspectors
    // (gallery, validate command, observability) see the v1 forms.
    out[key] = normalizeToV1(parsed.data)
  }
  return out
}
