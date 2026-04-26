/**
 * Template frontmatter parsing.
 *
 * A canvakit template is any file with YAML frontmatter carrying
 * `template: true`. `parseTemplate` splits frontmatter from body,
 * validates against the spec schema (permissive — unknown keys
 * round-trip), runs the data-source narrowing, and reports a
 * collection of warnings the caller can log / surface.
 *
 * The parser never throws on an author mistake — malformed frontmatter
 * returns `null`; partial templates pass through with the warnings
 * attached. Guilde's pre-extraction pipeline worked on the same
 * permissive philosophy; we preserve it.
 */

import matter from "gray-matter"
import { parseDataSourcesFrontmatter } from "./data-sources.js"
import {
  templateFrontmatterSchema,
  type ParsedTemplate,
  type TemplateFrontmatter,
  type ValidatedFrontmatter,
} from "./spec.js"

export interface ParseTemplateResult {
  template: ParsedTemplate | null
  warnings: string[]
}

/**
 * Parse a template file string. `path` is purely informational (used
 * in warning messages).
 */
export function parseTemplate(raw: string, path?: string): ParseTemplateResult {
  const warnings: string[] = []
  let split: matter.GrayMatterFile<string>
  try {
    split = matter(raw)
  } catch (err) {
    warnings.push(
      `frontmatter parse failed${path ? ` in ${path}` : ""}: ${
        err instanceof Error ? err.message : String(err)
      }`
    )
    return { template: null, warnings }
  }

  const rawFrontmatter = (split.data ?? {}) as Record<string, unknown>
  const body = split.content ?? ""

  // template: true is required. If missing, keep parsing but warn —
  // aligns with Guilde's "render anyway" behavior, and avoids surprise
  // hard failures on legacy files that predate the marker convention.
  if (rawFrontmatter.template !== true) {
    warnings.push(
      `missing \`template: true\` marker${path ? ` in ${path}` : ""} — rendering anyway; add the marker so tooling can detect this file as a canvakit template.`
    )
  }

  // Variables can come in an array-of-single-key-objects shape when
  // agents / humans author the YAML list form. Coerce to a flat map
  // so the render context merge gets a `Record<string, unknown>` as
  // expected.
  const variables = coerceVariablesShape(
    rawFrontmatter.variables,
    path,
    warnings
  )
  if (variables !== rawFrontmatter.variables) {
    rawFrontmatter.variables = variables
  }

  // Normalise dataSources via the narrowing + legacy-rewrite parser.
  // Unknown / malformed sources are dropped with a warning in the
  // data-sources module — we don't re-raise here.
  if (rawFrontmatter.dataSources !== undefined) {
    const normalised = parseDataSourcesFrontmatter(rawFrontmatter.dataSources)
    rawFrontmatter.dataSources = normalised
  }

  // Zod narrows type-wise, but .loose() means extras survive.
  const parsed = templateFrontmatterSchema.safeParse(rawFrontmatter)
  let frontmatter: TemplateFrontmatter
  if (!parsed.success) {
    warnings.push(
      `frontmatter validation errors${path ? ` in ${path}` : ""}: ${parsed.error.issues
        .map(i => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`
    )
    // Fall back to the raw object with `template: true` coerced — the
    // caller still gets something renderable.
    frontmatter = {
      ...rawFrontmatter,
      template: true,
    } as TemplateFrontmatter
  } else {
    frontmatter = parsed.data as ValidatedFrontmatter & TemplateFrontmatter
  }

  const refreshEvery = frontmatter.refreshEvery
  if (refreshEvery && !isValidRefreshPolicy(refreshEvery)) {
    warnings.push(
      `unknown refreshEvery value "${String(refreshEvery)}" — falling back to "manual". Accepted: manual | on-tool-change | <duration e.g. 60s / 5m / 1h>.`
    )
    frontmatter.refreshEvery = "manual"
  }

  return {
    template: { path, frontmatter, body },
    warnings,
  }
}

// ── variables coercion ──────────────────────────────────────────────

/**
 * Guilde-compat: accept `variables` as either a plain map or a YAML
 * list of single-key objects. The list form happens when a human /
 * agent writes `variables: - title: "x"` instead of `variables: { title: "x" }`.
 * Without coercion, spreading the list into the context assigns keys
 * as numeric indices and every `{{title}}` renders empty.
 */
function coerceVariablesShape(
  raw: unknown,
  path: string | undefined,
  warnings: string[]
): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (Array.isArray(raw)) {
    const merged: Record<string, unknown> = {}
    for (const entry of raw) {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        Object.assign(merged, entry as Record<string, unknown>)
      }
    }
    warnings.push(
      `${path ? path + ": " : ""}\`variables\` was a YAML list — merging each entry into one map. Prefer \`variables: { title: "..." }\` instead of \`variables: - title: "..."\` to avoid surprises.`
    )
    return merged
  }
  if (typeof raw === "object") return raw as Record<string, unknown>
  warnings.push(
    `${path ? path + ": " : ""}\`variables\` must be an object, got ${typeof raw}. Ignoring.`
  )
  return undefined
}

// ── refreshEvery shape check ────────────────────────────────────────

const DURATION_RE = /^\d+[smh]$/

function isValidRefreshPolicy(value: string): boolean {
  if (value === "manual" || value === "on-tool-change") return true
  return DURATION_RE.test(value)
}

/**
 * Parse a `refreshEvery` duration string into milliseconds. Returns
 * `null` for `"manual"` / `"on-tool-change"` / unparseable values —
 * callers that need a timer know they can't schedule one.
 */
export function refreshEveryToMs(value: string | undefined): number | null {
  if (!value) return null
  if (!DURATION_RE.test(value)) return null
  const unit = value.slice(-1) as "s" | "m" | "h"
  const amount = Number(value.slice(0, -1))
  switch (unit) {
    case "s":
      return amount * 1000
    case "m":
      return amount * 60 * 1000
    case "h":
      return amount * 60 * 60 * 1000
  }
}
