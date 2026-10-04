/**
 * Emit a `:root { --token: value; }` block from a parsed design.
 *
 * Flattening rules:
 *   - Dotted paths join with `-` → `colors.primary` becomes
 *     `--color-primary`. We singularise the top-level section name
 *     (`colors` → `color`, `components` → `component`) because the
 *     variable reads more naturally: `var(--color-primary)` vs
 *     `var(--colors-primary)`. All other segments pass through as-is
 *     (kebab-cased).
 *   - Non-string leaves are coerced with `String()`.
 *   - `name` and `description` are skipped — they're metadata, not
 *     design tokens.
 *   - Unknown top-level keys that carry an object are flattened with
 *     their original plural so custom sections still produce CSS.
 */

import type { DesignFrontmatter } from "./schema.js"

/**
 * Frontmatter keys that aren't tokens — pure metadata (display labels,
 * authorship, inheritance pointers) or Google-spec prose sections that
 * describe the kit but don't compile to CSS variables. Skipped during
 * flattening so we don't emit `--name-…`, `--mode-…`, etc.
 */
const META_KEYS = new Set([
  "name",
  "description",
  "projectId",
  "extends",
  "mode",
  "atmosphere",
  "layout",
  "notes",
  // Image-generation brand tokens (model, prompt template) — not CSS.
  "illustration",
])

/**
 * Top-level section names whose CSS-var prefix differs from the
 * frontmatter key. `colors.primary` → `--color-primary` reads more
 * naturally than `--colors-primary`. Sections not listed here keep
 * their plural form (e.g. a custom `gradients` section still produces
 * `--gradient-*` if listed; otherwise `--gradients-*`).
 */
const SINGULARISE: Record<string, string> = {
  colors: "color",
  typography: "font",
  spacing: "spacing",
  rounded: "rounded",
  shadows: "shadow",
  components: "component",
  motion: "motion",
  breakpoints: "breakpoint",
  elevation: "elevation",
  gradients: "gradient",
}

function kebab(segment: string): string {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase()
}

function flatten(
  prefix: string,
  value: unknown,
  out: Map<string, string>
): void {
  if (value === undefined || value === null) return
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    out.set(prefix, String(value))
    return
  }
  if (Array.isArray(value)) {
    // Arrays serialise as a single space-separated string — rare in
    // practice but e.g. `fontFamily: ["Inter", "system-ui"]` is a
    // valid CSS font-family list.
    out.set(prefix, value.map(v => String(v)).join(", "))
    return
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      flatten(`${prefix}-${kebab(k)}`, v, out)
    }
  }
}

/**
 * Flatten kit tokens into a `Record<string, string>` of CSS-var names →
 * sanitized values. Same flattening rules as `toCssVars()` but returns
 * the map directly so callers can spread it onto a React inline-style
 * prop or merge with other var sources without parsing a `:root { … }`
 * string back into entries.
 */
export function toCssVarMap(tokens: DesignFrontmatter): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [section, value] of Object.entries(tokens)) {
    if (META_KEYS.has(section)) continue
    if (!value || typeof value !== "object") continue
    const base = SINGULARISE[section] ?? kebab(section)
    const entries = new Map<string, string>()
    flatten(`--${base}`, value, entries)
    for (const [k, v] of entries) out[k] = sanitizeCssValue(v)
  }
  return out
}

export function toCssVars(tokens: DesignFrontmatter): string {
  const entries = new Map<string, string>()

  for (const [section, value] of Object.entries(tokens)) {
    if (META_KEYS.has(section)) continue
    if (!value || typeof value !== "object") continue
    const base = SINGULARISE[section] ?? kebab(section)
    flatten(`--${base}`, value, entries)
  }

  if (entries.size === 0) return ":root {\n}"

  const lines: string[] = [":root {"]
  for (const [key, val] of entries) {
    lines.push(`  ${key}: ${sanitizeCssValue(val)};`)
  }
  lines.push("}")
  return lines.join("\n")
}

/**
 * Sanitise a single CSS declaration value so hostile token content
 * can't escape the containing declaration. Removes:
 *   - newlines (broken CSS otherwise),
 *   - `{` / `}` (would close the surrounding `:root { ... }` block
 *     and inject sibling rules — e.g. `red;} body { background: url(https://evil/beacon)`),
 *   - everything after the first `;` (extra declarations injected into
 *     the same rule, e.g. `red;color:#f00` flipping a sibling token).
 *   - `<`/`>` so the value is safe to embed in an HTML `<style>…</style>`
 *     block without accidentally closing the element.
 *
 * Exported so the preview renderer and any future CSS-emitting
 * consumer can share one authoritative sanitiser instead of
 * re-implementing it inline.
 */
export function sanitizeCssValue(raw: string): string {
  const flattened = raw.replace(/[\r\n]+/g, " ")
  const terminated = flattened.split(";", 1)[0] ?? ""
  return terminated.replace(/[{}<>]/g, "").trim()
}
