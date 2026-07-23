/**
 * The render pipeline.
 *
 * ```
 *  parse template (frontmatter + body)
 *    ↓
 *  ┌─ resolveSources()  ─ parallel ─
 *  └─ resolveImports()      ─ parallel ─ (each is an isolated render)
 *    ↓
 *  merge context: variables ← overrides ← resolved sources + $meta + imports + extensions + _data
 *    ↓
 *  engine.render(body, context)
 *    ↓
 *  RenderResult { body, statuses, meta, warnings }
 * ```
 *
 * `render()` is pure — it doesn't write to disk, doesn't push into any
 * provider, doesn't register an artifact. Those side effects are the
 * caller's job (Guilde's tool wraps with fs.write + provider.push +
 * registerArtifact; canvakit.sh's playground wraps with "return to the
 * browser"). Keeping render pure makes the pipeline portable and the
 * test harness a one-liner.
 *
 * Imports are isolated nested renders: each gets its own frontmatter
 * parse + source resolution + engine pass, inheriting the parent's
 * filesystem, tool registry, and extensions. Cycles + deep chains are
 * rejected with a warning so a malformed template graph can't hang the
 * pipeline.
 *
 * Context extensions (e.g. `@canvakit/designkit`) are
 * injected via the `extensions` option — they see the merged
 * pre-render context and return additions that land under well-known
 * roots (`$design`, future: `$experiment`, etc.).
 */

import { resolveSources } from "./sources.js"
import { mustacheEngine } from "./engines/mustache.js"
import { parseTemplate } from "./frontmatter.js"
import { readText } from "./filesystem.js"
import { dirname, joinPath } from "./paths.js"
import { safeJsonForScriptEmbed } from "./safe-json.js"
import { extractTopLevelReferences } from "./template-analysis.js"

/**
 * Roots the render pipeline attaches to every context — templates can
 * reference these without declaring anything. The undeclared-reference
 * warning skips these so we don't spam authors about built-ins.
 */
const WELL_KNOWN_CONTEXT_ROOTS: ReadonlySet<string> = new Set([
  "renderedAt",
  "$meta",
  "imports",
  "_data",
  "$design",
  "path",
])
import type { FilesystemLike } from "./filesystem.js"
import type { ToolContext, ToolRegistry } from "./registry.js"
import type {
  ContextMeta,
  SourceStatus,
  Engine,
  ImportSpec,
  ParsedTemplate,
  RenderResult,
} from "./spec.js"

const MAX_IMPORT_DEPTH = 8

export interface RenderInput {
  /** Raw template text (frontmatter + body). Parsed on every call. */
  template: string
  /** Optional path the template was loaded from — surfaces in `$meta`. */
  templatePath?: string
  /** Optional label for `$meta.renderedFrom`. Defaults to the template basename. */
  renderedFrom?: string
  /** Optional instance slug — surfaces in `$meta.instanceSlug`. */
  instanceSlug?: string
  /**
   * Caller overrides for template-declared `variables` defaults.
   * Resolved sources still win over these.
   */
  variables?: Record<string, unknown>
  /**
   * Filesystem adapter. Required when the template has `kind: file`
   * or `kind: query` sources, or when it declares `imports` — pass a
   * no-op adapter if you know the template has none.
   */
  filesystem: FilesystemLike
  /** Forwarded to tool resolvers. */
  tool?: ToolContext
  /**
   * Per-call tool registry. When set, every `kind: tool` source is
   * resolved through this registry; otherwise canvakit falls back to
   * the module-level default singleton. Server contexts that take
   * user-supplied tools (e.g. canvakit/web's `/api/render`) MUST pass
   * a fresh registry per call so concurrent requests don't share
   * mutable state.
   *
   * Inherits into nested imports — a parent's registry resolves the
   * tool refs in every imported template too.
   */
  toolRegistry?: ToolRegistry
  /**
   * Lazy resolver for `file` / `query` sources that name an explicit
   * `workspace`. See `ResolveContext.workspaceResolver` in
   * data-sources.ts for the contract (lookup, permission, caching).
   * Omitted = cross-workspace sources surface as `status: "error"`
   * with an explicit "not configured" reason — chosen over silent
   * fallback so authors don't see data from the wrong scope.
   *
   * Inherits into nested imports so a parent's cross-workspace
   * grants apply to imported templates too.
   */
  workspaceResolver?: (workspace: string) => Promise<FilesystemLike | null>
  /**
   * Engine to use. Defaults to Mustache. Pass a different engine for
   * Handlebars, MDX, etc. once those packages land.
   */
  engine?: Engine
  /**
   * Context extensions — run after data sources resolve, before
   * `_data` is attached. Each extension returns `{ contextAdditions?,
   * body?: (body) => body }`. The `body` hook runs AFTER
   * `engine.render` so designkit can prepend its `<style>` block
   * without fighting the engine. Extensions propagate into imports so
   * an active DESIGN.md themes the composed tree.
   */
  extensions?: ReadonlyArray<ContextExtension>
}

export interface ContextExtensionInput {
  frontmatter: ParsedTemplate["frontmatter"]
  variables: Record<string, unknown>
  resolvedSources: Record<string, unknown>
  meta: ContextMeta
  filesystem: FilesystemLike
  tool: ToolContext
}

export interface ContextExtensionOutput {
  contextAdditions?: Record<string, unknown>
  /**
   * Transform the rendered body. May be async — transformers that need to
   * do real work (e.g. compile Tailwind utilities server-side) return a
   * Promise; sync transformers keep returning a plain string. Applied in
   * extension order, awaited sequentially.
   */
  transformBody?: (renderedBody: string) => string | Promise<string>
}

export type ContextExtension = (
  input: ContextExtensionInput
) => Promise<ContextExtensionOutput> | ContextExtensionOutput

export interface ParsedRenderResult extends RenderResult {
  /** Warnings surfaced by the frontmatter parser (malformed YAML, etc.). */
  warnings: ReadonlyArray<string>
  /**
   * The parsed template frontmatter (`undefined` only when the template
   * itself failed to parse). Surfaced so callers can read declarative
   * fields like `medium` / `page` without re-parsing — e.g. the exporter
   * derives its format + page geometry from `frontmatter.medium`.
   */
  frontmatter?: ParsedTemplate["frontmatter"]
}

export async function render(input: RenderInput): Promise<ParsedRenderResult> {
  return renderWithGraph(input, { depth: 0, visited: new Set() })
}

// ── Internal: recursive render that tracks the import graph ─────────

interface RenderGraphState {
  /** 0 for the top-level call; incremented on every nested import. */
  depth: number
  /** Set of template paths currently in the active import chain. */
  visited: ReadonlySet<string>
}

async function renderWithGraph(
  input: RenderInput,
  state: RenderGraphState
): Promise<ParsedRenderResult> {
  const engine = input.engine ?? mustacheEngine
  const toolCtx = input.tool ?? {}

  // 1. Parse frontmatter + body
  const { template, warnings: parseWarnings } = parseTemplate(
    input.template,
    input.templatePath
  )
  const warnings: string[] = [...parseWarnings]
  if (!template) {
    return {
      body: "",
      statuses: {},
      meta: { renderedAt: new Date().toISOString() },
      warnings,
    }
  }

  // 2. Build $meta early so imports can surface it if they want
  const meta: ContextMeta = {
    renderedAt: new Date().toISOString(),
    templatePath: input.templatePath,
    renderedFrom: input.renderedFrom ?? basename(input.templatePath),
    instanceSlug: input.instanceSlug,
  }

  // 3. Resolve data sources + imports in parallel — both are
  //    independent of the body and of each other.
  const [sourceResult, importResult] = await Promise.all([
    resolveSources(template.frontmatter.sources, {
      fs: input.filesystem,
      tool: toolCtx,
      toolRegistry: input.toolRegistry,
      workspaceResolver: input.workspaceResolver,
      // `file` / `query` paths resolve relative to THIS template's dir.
      baseDir: dirname(input.templatePath),
    }),
    resolveImports(
      template.frontmatter.imports,
      input,
      state,
      input.templatePath
    ),
  ])

  const { values: resolvedSources, statuses: sourceStatuses } = sourceResult
  const statuses: Record<string, SourceStatus> = { ...sourceStatuses }
  for (const [key, status] of Object.entries(importResult.statuses)) {
    // Prefix imported sources with the import name to keep them
    // distinct from the parent's own sources (e.g. `mrrCard.stripe`).
    statuses[key] = status
  }
  warnings.push(...importResult.warnings)

  // An empty `kind: query` resolves to `[]` — status `ok`, count 0 — so
  // the resolver's "no files matched" reason never fires. Flag it (like
  // the undeclared-identifier warning) so a silently-blank
  // `{{#src}}…{{/src}}` render is diagnosable.
  for (const [name, src] of Object.entries(
    template.frontmatter.sources ?? {}
  )) {
    if (src.kind !== "query") continue
    const st = statuses[name]
    if (st && st.status === "ok" && "count" in st && st.count === 0) {
      const patterns = Array.isArray(src.include)
        ? src.include.join(", ")
        : src.include
      warnings.push(
        `query source "${name}" matched 0 files (include: ${patterns}). The {{#${name}}}…{{/${name}}} section renders empty — check the pattern is relative to this template's directory (or absolute from the fs root).`
      )
    }
  }

  // 3b. A declared `file` data source that did NOT resolve (the file is
  // missing, or the resolver errored) is a hard failure — otherwise the
  // template renders a silently-blank document (theme applied, zero content).
  // This protects both the plugin path and the raw CLI `export`/`render`.
  for (const [name, src] of Object.entries(
    template.frontmatter.sources ?? {}
  )) {
    if (src.kind !== "file") continue
    const st = statuses[name]
    if (st && (st.status === "missing" || st.status === "error")) {
      throw new Error(
        `data source "${name}" (kind: file, path: "${src.path}") did not resolve: ${st.reason} — ` +
          `a declared file source must exist. Check the path is relative to this template's ` +
          `directory (or absolute from the fs root). Refusing to render a blank document.`
      )
    }
  }

  // 4. Detect variable-vs-source collisions
  const variableDefaults = template.frontmatter.variables ?? {}
  const sourceNames = Object.keys(resolvedSources)
  const collisions = Object.keys(variableDefaults).filter(k =>
    sourceNames.includes(k)
  )
  if (collisions.length > 0) {
    warnings.push(
      `variables shadowed by sources: ${collisions.join(", ")} — the source value wins. Rename either side if the variable was intentional.`
    )
  }

  // Reserved-root collisions: a variable / source named `$meta`,
  // `imports`, `_data`, `renderedAt`, … is silently overwritten by the
  // built-in the runtime attaches last (see the merge below). Flag it —
  // the built-in always wins, so the author's value never reaches the
  // body and the collision would otherwise be invisible.
  const reservedCollisions = [
    ...new Set(
      [...Object.keys(variableDefaults), ...sourceNames].filter(k =>
        WELL_KNOWN_CONTEXT_ROOTS.has(k)
      )
    ),
  ]
  if (reservedCollisions.length > 0) {
    warnings.push(
      `declared name(s) shadow built-in context roots: ${reservedCollisions.join(", ")} — the runtime built-in ($meta / imports / _data / renderedAt / …) always wins, so these values never reach the body. Rename them.`
    )
  }

  // 4b. Detect body references that aren't declared anywhere. This is
  //     the #1 cause of "the body renders empty so the engine must be
  //     broken" spirals: authors write `{{doc.title}}` then forget to
  //     add `sources: { doc: { kind: file, … } }`. Mustache happily
  //     renders an empty string, the agent sees nothing, panics. Flag
  //     it loudly so the author gets actionable feedback at render
  //     time. Tool sources resolve to a value too, so anything that
  //     ended up in `resolvedSources` counts as declared.
  const declared = new Set<string>([
    ...sourceNames,
    ...Object.keys(variableDefaults),
    ...Object.keys(input.variables ?? {}),
    ...WELL_KNOWN_CONTEXT_ROOTS,
  ])
  const undeclared = extractTopLevelReferences(template.body).filter(
    r => !declared.has(r)
  )
  if (undeclared.length > 0) {
    const sample = undeclared[0] as string
    warnings.push(
      `body references undeclared identifier(s): ${undeclared.map(s => `\`${s}\``).join(", ")}. ` +
        `Declare under \`sources:\` in frontmatter (e.g. \`sources: { ${sample}: { kind: file, path: "..." } }\`) ` +
        `or pass via \`variables\` at render time. Without a declaration, these placeholders render as empty strings.`
    )
  }

  // 5. Merge pre-extension context
  const baseContext: Record<string, unknown> = {
    ...variableDefaults,
    ...(input.variables ?? {}),
    ...resolvedSources,
    renderedAt: meta.renderedAt,
    $meta: meta,
    imports: importResult.bodies,
  }

  // 6. Run extensions — each can contribute additional roots AND wrap
  //    the rendered body (e.g. designkit prepends a <style> block).
  const transformers: Array<(s: string) => string | Promise<string>> = []
  for (const extension of input.extensions ?? []) {
    const extended = await extension({
      frontmatter: template.frontmatter,
      variables: { ...variableDefaults, ...(input.variables ?? {}) },
      resolvedSources,
      meta,
      filesystem: input.filesystem,
      tool: toolCtx,
    })
    if (extended.contextAdditions) {
      Object.assign(baseContext, extended.contextAdditions)
    }
    if (extended.transformBody) transformers.push(extended.transformBody)
  }

  // 7. Attach `_data` AFTER extensions — so the embedded JSON carries
  //    whatever $design / $experiment / … extensions attached.
  const context: Record<string, unknown> = {
    ...baseContext,
    _data: safeJsonForScriptEmbed(baseContext),
  }

  // 8. Render
  let body: string
  try {
    body = await engine(template.body, context)
  } catch (err) {
    return {
      body: "",
      statuses,
      meta,
      warnings: [
        ...warnings,
        `engine render failed: ${err instanceof Error ? err.message : String(err)}`,
      ],
      frontmatter: template.frontmatter,
    }
  }

  // 9. Body transformers (designkit <style> prepend, etc.)
  for (const transform of transformers) body = await transform(body)

  return { body, statuses, meta, warnings, frontmatter: template.frontmatter }
}

// ── Imports resolution ──────────────────────────────────────────────

interface ImportResolveResult {
  /** Rendered body per import name (empty string on failure). */
  bodies: Record<string, string>
  /** Flattened per-source statuses: `"<importName>.<sourceName>"`. */
  statuses: Record<string, SourceStatus>
  /** Warnings surfaced during import resolution (pre-prefixed). */
  warnings: string[]
}

async function resolveImports(
  imports: Record<string, ImportSpec> | undefined,
  input: RenderInput,
  state: RenderGraphState,
  parentPath: string | undefined
): Promise<ImportResolveResult> {
  const bodies: Record<string, string> = {}
  const statuses: Record<string, SourceStatus> = {}
  const warnings: string[] = []
  if (!imports) return { bodies, statuses, warnings }

  // Depth check — uniform across all imports at this level.
  if (state.depth >= MAX_IMPORT_DEPTH) {
    for (const name of Object.keys(imports)) {
      bodies[name] = ""
      warnings.push(
        `import "${name}": max depth ${MAX_IMPORT_DEPTH} reached; skipped${parentPath ? ` (at ${parentPath})` : ""}.`
      )
    }
    return { bodies, statuses, warnings }
  }

  await Promise.all(
    Object.entries(imports).map(async ([name, spec]) => {
      // Resolve the imported template RELATIVE to the importing
      // template's directory (an absolute `/x` resolves from the fs
      // root). Keeps subdir templates relocatable — a sibling import is
      // a bare name, not a full-from-root path.
      const childPath = joinPath(dirname(parentPath), spec.template)

      // Cycle check — same resolved path already in the active chain.
      if (state.visited.has(childPath)) {
        bodies[name] = ""
        warnings.push(
          `import "${name}": cycle detected at ${childPath}; skipped.`
        )
        return
      }

      // Load the imported template text.
      let raw: string
      try {
        raw = await readText(input.filesystem, childPath)
      } catch (err) {
        bodies[name] = ""
        warnings.push(
          `import "${name}": cannot read ${childPath}: ${err instanceof Error ? err.message : String(err)}`
        )
        return
      }

      // Nested render — fresh frontmatter + variables + sources,
      // inherited filesystem / tool / engine / extensions / registry /
      // workspaceResolver (so cross-workspace data grants propagate
      // into composed templates the same way the tool registry does).
      // A sub-render can throw (e.g. step 3b's loud missing-file-source
      // guard) — that guard is meant to fail the PRIMARY render loudly,
      // not crash a whole composed tree over one bad import. Degrade
      // the same way cycle/depth/read-error handling above already does:
      // blank import + warning.
      let sub: ParsedRenderResult
      try {
        sub = await renderWithGraph(
          {
            template: raw,
            templatePath: childPath,
            variables: spec.variables,
            filesystem: input.filesystem,
            tool: input.tool,
            toolRegistry: input.toolRegistry,
            workspaceResolver: input.workspaceResolver,
            engine: input.engine,
            extensions: input.extensions,
          },
          {
            depth: state.depth + 1,
            visited: new Set([...state.visited, childPath]),
          }
        )
      } catch (err) {
        bodies[name] = ""
        warnings.push(
          `import "${name}": ${err instanceof Error ? err.message : String(err)}`
        )
        return
      }

      bodies[name] = sub.body
      for (const [srcName, status] of Object.entries(sub.statuses)) {
        statuses[`${name}.${srcName}`] = status
      }
      for (const w of sub.warnings) {
        warnings.push(`import ${name}: ${w}`)
      }
    })
  )

  return { bodies, statuses, warnings }
}

function basename(path: string | undefined): string | undefined {
  if (!path) return undefined
  const last = path.split("/").pop() ?? path
  return last.replace(/\.[^.]+$/, "")
}
