/**
 * Parse a DESIGN.md source string into validated tokens + prose.
 *
 * Pipeline:
 *   1. `gray-matter` splits the YAML frontmatter from the markdown body.
 *   2. Zod validates the frontmatter shape (permissive — see schema.ts).
 *   3. Token references of the form `{path.to.token}` are resolved
 *      recursively against the full frontmatter tree. Circular refs
 *      are detected and left as-is with a silent skip so a broken
 *      design doesn't crash the render pipeline.
 *
 * Unresolved references (pointing at a missing path) are left
 * untouched — consumers can decide whether that's an error or a
 * placeholder. We don't throw, because downstream (canvas-render,
 * the editor) needs to keep working on in-progress designs.
 */

import matter from "gray-matter"
import {
  designFrontmatterSchema,
  type DesignFrontmatter,
  type ParsedDesign,
} from "./schema.js"

const TOKEN_REF = /\{([a-zA-Z0-9_.-]+)\}/g
// Bound recursion on the reference resolver — practical limit for any
// real design, cheap to bump if a case appears.
const MAX_REF_DEPTH = 8

/**
 * Options for `parseDesign`. The `parents` map is consulted when the
 * frontmatter declares `extends: <name>` — the parser pulls the
 * corresponding source string from the map, parses it (recursively,
 * with cycle detection), and deep-merges its tokens before resolving
 * references on this kit.
 */
export interface ParseDesignOptions {
  /** name → DESIGN.md source for any kit that may appear in an `extends` chain. */
  parents?: Map<string, string>
}

/**
 * Validation-error wrapper that carries the zod issue list so callers
 * (e.g. `editDesign` tool) can surface precise field paths.
 */
export class DesignValidationError extends Error {
  constructor(
    message: string,
    public readonly issues: { path: string; message: string }[]
  ) {
    super(message)
    this.name = "DesignValidationError"
  }
}

/**
 * Walk a nested frontmatter object and substitute `{path.to.token}`
 * references with the resolved value from the same object. Non-string
 * leaves (numbers, booleans, arrays of scalars) are passed through
 * unchanged.
 */
function resolveReferences(
  root: DesignFrontmatter,
  value: unknown,
  depth: number,
  seen: Set<string>
): unknown {
  if (depth > MAX_REF_DEPTH) return value
  if (typeof value === "string") {
    return value.replace(TOKEN_REF, (match, path: string) => {
      if (seen.has(path)) return match
      const resolved = lookupPath(
        root as unknown as Record<string, unknown>,
        path
      )
      if (resolved === undefined || resolved === null) return match
      if (typeof resolved !== "string") return String(resolved)
      const next = new Set(seen)
      next.add(path)
      const expanded = resolveReferences(root, resolved, depth + 1, next)
      return typeof expanded === "string" ? expanded : String(expanded)
    })
  }
  if (Array.isArray(value)) {
    return value.map(v => resolveReferences(root, v, depth + 1, seen))
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = resolveReferences(root, v, depth + 1, seen)
    }
    return out
  }
  return value
}

function lookupPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".")
  let cursor: unknown = obj
  for (const p of parts) {
    if (cursor && typeof cursor === "object" && p in (cursor as object)) {
      cursor = (cursor as Record<string, unknown>)[p]
    } else {
      return undefined
    }
  }
  return cursor
}

/**
 * Deep-merge two parsed frontmatter trees. Child wins on key conflicts.
 *
 * - Plain objects (colors map, typography rules, components, etc.) are
 *   merged key-by-key, recursively.
 * - Scalars and arrays are replaced wholesale by child.
 * - Used to layer a child kit's overrides on top of a parent kit
 *   resolved via `extends`. The `extends` field itself is consumed
 *   here and not propagated forward.
 */
function mergeFrontmatter(
  parent: DesignFrontmatter,
  child: DesignFrontmatter
): DesignFrontmatter {
  const out: Record<string, unknown> = {}
  const parentRec = parent as unknown as Record<string, unknown>
  const childRec = child as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(parentRec), ...Object.keys(childRec)])
  for (const k of keys) {
    if (k === "extends") continue // consumed
    const p = parentRec[k]
    const c = childRec[k]
    if (c === undefined) {
      out[k] = p
    } else if (p === undefined) {
      out[k] = c
    } else if (isPlainObject(p) && isPlainObject(c)) {
      out[k] = mergeRecord(
        p as Record<string, unknown>,
        c as Record<string, unknown>
      )
    } else {
      out[k] = c
    }
  }
  return out as DesignFrontmatter
}

function mergeRecord(
  parent: Record<string, unknown>,
  child: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...parent }
  for (const [k, v] of Object.entries(child)) {
    const existing = out[k]
    if (isPlainObject(existing) && isPlainObject(v)) {
      out[k] = mergeRecord(
        existing as Record<string, unknown>,
        v as Record<string, unknown>
      )
    } else {
      out[k] = v
    }
  }
  return out
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  )
}

/**
 * Internal: parse a source string without resolving token refs, while
 * walking the `extends` chain. Returns the merged-but-unresolved tokens
 * plus the leaf prose. Cycle detection raises DesignValidationError.
 */
function parseAndMerge(
  source: string,
  options: ParseDesignOptions,
  seen: Set<string>
): { tokens: DesignFrontmatter; prose: string } {
  const input = source ?? ""
  if (!input.trim()) {
    return {
      tokens: designFrontmatterSchema.parse({}),
      prose: "",
    }
  }

  let parsed: matter.GrayMatterFile<string>
  try {
    parsed = matter(input)
  } catch (err) {
    throw new DesignValidationError(
      `Failed to parse DESIGN.md frontmatter: ${
        err instanceof Error ? err.message : String(err)
      }`,
      []
    )
  }

  const data = (parsed.data ?? {}) as Record<string, unknown>
  const result = designFrontmatterSchema.safeParse(data)
  if (!result.success) {
    const issues = result.error.issues.map(i => ({
      path: i.path.map(String).join("."),
      message: i.message,
    }))
    const summary = issues
      .map(i => `${i.path || "<root>"}: ${i.message}`)
      .join("; ")
    throw new DesignValidationError(
      `DESIGN.md validation failed — ${summary}`,
      issues
    )
  }

  const tokens = result.data

  if (typeof tokens.extends !== "string" || tokens.extends.length === 0) {
    return { tokens, prose: parsed.content ?? "" }
  }

  const parentName = tokens.extends
  if (seen.has(parentName)) {
    throw new DesignValidationError(
      `DESIGN.md extends cycle: ${[...seen, parentName].join(" → ")}`,
      [{ path: "extends", message: `cycle through ${parentName}` }]
    )
  }
  const parentSource = options.parents?.get(parentName)
  if (parentSource === undefined) {
    throw new DesignValidationError(
      `DESIGN.md extends unknown parent kit: ${parentName}`,
      [
        {
          path: "extends",
          message: `parent "${parentName}" not in parents map`,
        },
      ]
    )
  }

  const nextSeen = new Set(seen)
  nextSeen.add(parentName)
  const parentResult = parseAndMerge(parentSource, options, nextSeen)
  const merged = mergeFrontmatter(parentResult.tokens, tokens)
  return { tokens: merged, prose: parsed.content ?? "" }
}

/**
 * Parse a DESIGN.md source string.
 *
 * - Empty / whitespace-only source returns a blank design (no tokens,
 *   empty prose) so callers can render "no design active" paths without
 *   branching on null.
 * - Missing frontmatter is treated as an empty design (prose-only
 *   markdown is valid).
 * - Invalid YAML throws a `DesignValidationError` with the underlying
 *   message so the caller can surface it to the agent.
 * - `options.parents` provides the source for any kit referenced via
 *   `extends:` in the frontmatter. Parents are parsed first, their
 *   tokens deep-merged, then this kit's tokens overlay on top. Cycles
 *   and unknown parents raise DesignValidationError.
 */
export function parseDesign(
  source: string,
  options: ParseDesignOptions = {}
): ParsedDesign {
  const merged = parseAndMerge(source, options, new Set())
  const resolved = resolveReferences(
    merged.tokens,
    merged.tokens,
    0,
    new Set()
  ) as DesignFrontmatter | undefined

  const finalTokens = (resolved ?? merged.tokens) as DesignFrontmatter
  const name = typeof finalTokens.name === "string" ? finalTokens.name : null

  return {
    name,
    tokens: finalTokens,
    prose: merged.prose,
  }
}
