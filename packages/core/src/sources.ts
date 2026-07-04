/**
 * Data-source orchestration.
 *
 * `resolveSources` takes a validated `sources` map, runs every
 * entry through its resolver in parallel, and returns:
 *   - `values`: the raw resolved data, keyed by source name — this is
 *     what the render pipeline spreads into the Mustache context
 *   - `statuses`: per-source `{ ok | missing | error }` report
 *
 * One broken source degrades its own key (value becomes `null`, status
 * captures the reason). Never throws. Render completes even if several
 * sources fail.
 *
 * `parseSourcesFrontmatter` is defensive — it consumes `unknown`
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
  sourceSchema,
  type Source,
  type SourceStatus,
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
   * Directory of the template whose sources these are — used to resolve
   * `file` / `query` paths RELATIVE to the importing template (an
   * absolute `/x` path resolves from the fs root). Defaults to `""`
   * (workspace root) when omitted, preserving root-relative behaviour
   * for callers that don't thread a base dir.
   */
  baseDir?: string
  /**
   * Per-call tool registry. When set, `kind: tool` resolution goes
   * through this registry; otherwise we fall back to the module-level
   * default singleton. Server contexts that take user-supplied tools
   * MUST pass a fresh registry per call to avoid concurrent requests
   * clobbering each other.
   */
  toolRegistry?: ToolRegistry
  /**
   * Lazy resolver for `file` / `query` data sources that name an
   * explicit `workspace`. The host is responsible for:
   *   - resolving the workspace slug or id to a `FilesystemLike`,
   *   - enforcing access control (the caller MUST have read access
   *     to the target workspace) — throw or return `null` on denial,
   *   - caching the result for the duration of the render call so
   *     multiple data sources referencing the same workspace don't
   *     re-initialize the filesystem.
   *
   * When omitted, sources that specify `workspace` are surfaced as
   * `status: "error"` with a "cross-workspace not configured"
   * reason — this is intentional so authors don't silently see
   * data from the wrong scope.
   */
  workspaceResolver?: (workspace: string) => Promise<FilesystemLike | null>
}

export async function resolveSource(
  source: Source,
  ctx: ResolveContext
): Promise<{ value: unknown; status: SourceStatus }> {
  try {
    // Rewrite in case a caller invokes resolveSource directly with
    // a legacy-shaped source — belt-and-suspenders; the parser already
    // normalises frontmatter-declared sources at parse time.
    const v1 = normalizeToV1(source)
    // Cross-workspace selector: when a `file`/`query` source names an
    // explicit `workspace`, swap the filesystem for THAT source only.
    // The default `ctx.fs` (the canvas's pinned workspace) remains
    // untouched so sibling sources without a `workspace` field still
    // resolve against the canvas's own scope. Permission / lookup is
    // the host's job — see `ResolveContext.workspaceResolver` doc.
    const sourceCtx = await resolveSourceContext(v1, ctx)
    if (sourceCtx.outcome === "error") {
      return { value: null, status: sourceCtx.status }
    }
    const value = await dispatchV1(v1, sourceCtx.ctx)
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
 * Swap `ctx.fs` for the cross-workspace target when a `file` / `query`
 * source declares `workspace`. Returns an error status when the source
 * asks for a workspace but the host didn't wire a resolver, or when
 * the resolver returned null (= access denied / not found) — caller
 * propagates the status instead of falling through to the default fs,
 * which would silently render the wrong data.
 *
 * Tool / static sources don't read the filesystem, so the swap is
 * skipped for them.
 */
async function resolveSourceContext(
  source: V1Source,
  ctx: ResolveContext
): Promise<
  | { outcome: "ok"; ctx: ResolveContext }
  | { outcome: "error"; status: SourceStatus }
> {
  if (source.kind !== "file" && source.kind !== "query") {
    return { outcome: "ok", ctx }
  }
  const workspace = source.workspace
  if (!workspace) return { outcome: "ok", ctx }
  if (!ctx.workspaceResolver) {
    return {
      outcome: "error",
      status: {
        status: "error",
        reason: `data source declared workspace: "${workspace}" but host did not configure a workspaceResolver — cross-workspace data is not enabled in this runtime.`,
      },
    }
  }
  const fs = await ctx.workspaceResolver(workspace)
  if (!fs) {
    return {
      outcome: "error",
      status: {
        status: "error",
        reason: `workspace "${workspace}" is not accessible (caller may lack permission, or the workspace does not exist).`,
      },
    }
  }
  return { outcome: "ok", ctx: { ...ctx, fs } }
}

/**
 * Resolve a whole `sources` map in parallel. Returns both the
 * values (spread into the Mustache context) and the per-source status
 * report (surfaced by the render result).
 */
export async function resolveSources(
  sources: Record<string, Source> | undefined,
  ctx: ResolveContext
): Promise<{
  values: Record<string, unknown>
  statuses: Record<string, SourceStatus>
}> {
  if (!sources) return { values: {}, statuses: {} }
  const entries = await Promise.all(
    Object.entries(sources).map(async ([key, source]) => {
      const { value, status } = await resolveSource(source, ctx)
      return [key, value, status] as const
    })
  )
  const values: Record<string, unknown> = {}
  const statuses: Record<string, SourceStatus> = {}
  for (const [key, value, status] of entries) {
    values[key] = value
    statuses[key] = status
  }
  return { values, statuses }
}

// ── Legacy → v1 rewrite ─────────────────────────────────────────────
//
// The rewrite happens at PARSE time (here in parseSourcesFrontmatter
// below) so the frontmatter stored on the parsed template already
// carries v1 shapes — tools that inspect a template (the gallery, the
// validate command, observability) see the normalised form. Runtime
// resolution only needs to handle v1 kinds.
//
// Deleting the rewrite in v2 is a one-line change: drop the two
// `if (source.kind === ...)` branches in `normalizeToV1`.

type V1Source = ToolSource | StaticSource | FileSource | QuerySource

function normalizeToV1(source: Source): V1Source {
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
      workspace: source.workspace,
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
      return resolveFile(source, ctx.fs, ctx.baseDir)
    case "query":
      return resolveQuery(source, ctx.fs, ctx.baseDir)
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
export function parseSourcesFrontmatter(
  raw: unknown
): Record<string, Source> | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const out: Record<string, Source> = {}
  for (const [key, rawSource] of Object.entries(
    raw as Record<string, unknown>
  )) {
    const parsed = sourceSchema.safeParse(rawSource)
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
