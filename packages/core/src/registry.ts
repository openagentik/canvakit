/**
 * Tool registry — unified resolution for `kind: tool` references.
 *
 * Collapses Guilde's three pre-extraction APIs
 * (`registerIntegrationResolver`, `registerToolResolver`,
 * `registerBuiltinTools`) into one `register(match, resolver)` surface.
 * The `match` string distinguishes the three previous shapes:
 *
 *   - flat id             — `"searchFlights"`
 *   - namespaced wildcard — `"stripe.*"` / `"notion.pages.*"`
 *   - MCP prefix          — `"mcp://myserver/*"`
 *
 * Resolution precedence (documented in the spec):
 *   1. exact flat id hit
 *   2. longest matching wildcard pattern
 *   3. MCP fallback if the ref begins with `mcp://`
 *
 * **Two scopes**: a process-wide `defaultRegistry` reachable through the
 * module-level functions (`registerTool`, `invokeTool`, …) AND ad-hoc
 * `ToolRegistry` instances created via `createToolRegistry()`. The
 * default singleton suits boot-time wiring (Guilde's data-sources-init
 * registers a catch-all `"*"` once at startup) and the CLI (single
 * process). For server contexts that take per-request user-supplied
 * tools (e.g. canvakit/web's `/api/render`), create a fresh registry
 * per call and pass it via `RenderInput.toolRegistry` — that keeps
 * concurrent requests from clobbering each other's resolvers.
 */

export interface ToolContext {
  /**
   * Optional scope for the caller (e.g. a guild id). Opaque to the
   * registry; passed through to the resolver so resolvers can scope
   * behaviour per caller without canvakit knowing what scope means.
   */
  scopeId?: string
  /** Free-form extras the host can pass through. */
  extra?: Record<string, unknown>
}

export type ToolResolver = (
  ref: string,
  params: Record<string, unknown> | undefined,
  ctx: ToolContext
) => Promise<unknown>

interface RegisteredEntry {
  kind: "flat" | "wildcard" | "mcp"
  /** Raw match string as registered. */
  match: string
  /** Prefix used for match tests (without the trailing `*`). */
  prefix: string
  resolver: ToolResolver
}

/**
 * Self-contained tool registry. Each instance owns its own entry list
 * — registering on one instance never touches another.
 */
export class ToolRegistry {
  private readonly entries: RegisteredEntry[] = []

  /**
   * Register a resolver for tool refs matching `match`. Calling again
   * with the same `match` replaces the previous resolver (enables
   * re-registration during dev / hot reload).
   */
  register(match: string, resolver: ToolResolver): void {
    const kind = classify(match)
    const prefix = kind === "flat" ? match : stripTrailingStar(match)
    const existing = this.entries.findIndex(e => e.match === match)
    const entry: RegisteredEntry = { kind, match, prefix, resolver }
    if (existing >= 0) {
      this.entries[existing] = entry
    } else {
      this.entries.push(entry)
    }
  }

  /** Remove a previously registered resolver. Returns true if removed. */
  unregister(match: string): boolean {
    const idx = this.entries.findIndex(e => e.match === match)
    if (idx < 0) return false
    this.entries.splice(idx, 1)
    return true
  }

  /** Clear every registration. Intended for test teardown only. */
  clear(): void {
    this.entries.length = 0
  }

  /** Inspect what's registered. Useful for validate/dry-run tooling. */
  list(): ReadonlyArray<{ match: string; kind: RegisteredEntry["kind"] }> {
    return this.entries.map(({ match, kind }) => ({ match, kind }))
  }

  /**
   * Resolve a tool ref to its registered resolver. Returns `null` when
   * no match — caller decides whether that's an error or a missing
   * value. Precedence: flat exact > longest wildcard > mcp.
   */
  resolve(ref: string): ToolResolver | null {
    // 1. Exact flat match.
    const flat = this.entries.find(e => e.kind === "flat" && e.match === ref)
    if (flat) return flat.resolver

    // 2. Longest wildcard match (namespace or mcp).
    let best: RegisteredEntry | null = null
    for (const entry of this.entries) {
      if (entry.kind === "flat") continue
      if (entry.kind === "mcp" && !ref.startsWith("mcp://")) continue
      if (ref.startsWith(entry.prefix)) {
        if (!best || entry.prefix.length > best.prefix.length) best = entry
      }
    }
    return best?.resolver ?? null
  }

  /**
   * Execute a registered tool. The common path for resolvers — returns
   * null when unregistered (so the caller's status reporter can surface
   * "missing tool: <ref>" cleanly) and propagates resolver errors.
   */
  async invoke(
    ref: string,
    params: Record<string, unknown> | undefined,
    ctx: ToolContext
  ): Promise<unknown> {
    const resolver = this.resolve(ref)
    if (!resolver) return null
    return resolver(ref, params, ctx)
  }
}

/** Construct a fresh, isolated registry. */
export function createToolRegistry(): ToolRegistry {
  return new ToolRegistry()
}

// ── Default singleton + module-level wrappers ──────────────────────
//
// The default registry powers boot-time wiring (Guilde's
// data-sources-init registers a catch-all `"*"` here once at startup)
// and the CLI (single-process, no concurrent mutators). Concurrent
// server contexts should create their own registry via
// `createToolRegistry()` and pass it through `RenderInput.toolRegistry`.

const defaultRegistry = new ToolRegistry()

export function registerTool(match: string, resolver: ToolResolver): void {
  defaultRegistry.register(match, resolver)
}

export function unregisterTool(match: string): boolean {
  return defaultRegistry.unregister(match)
}

/** Clear every registration on the default singleton. Test teardown only. */
export function _clearToolRegistry(): void {
  defaultRegistry.clear()
}

export function listRegisteredTools(): ReadonlyArray<{
  match: string
  kind: RegisteredEntry["kind"]
}> {
  return defaultRegistry.list()
}

export function resolveToolRef(ref: string): ToolResolver | null {
  return defaultRegistry.resolve(ref)
}

export async function invokeTool(
  ref: string,
  params: Record<string, unknown> | undefined,
  ctx: ToolContext
): Promise<unknown> {
  return defaultRegistry.invoke(ref, params, ctx)
}

/** The shared singleton — exported so render-pipeline glue can fall
 *  back to it when no per-call registry was supplied. */
export function getDefaultToolRegistry(): ToolRegistry {
  return defaultRegistry
}

// ── Helpers ─────────────────────────────────────────────────────────

function classify(match: string): RegisteredEntry["kind"] {
  if (match.startsWith("mcp://")) return "mcp"
  if (match.endsWith("*")) return "wildcard"
  return "flat"
}

function stripTrailingStar(match: string): string {
  return match.endsWith("*") ? match.slice(0, -1) : match
}
