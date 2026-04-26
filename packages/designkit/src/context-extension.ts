/**
 * `designkitExtension` — plug into canvakit's `render({ extensions })`.
 *
 * Contributes two things to a render:
 *   1. `$design` context root — flattened design tokens so templates
 *      can reference `{{$design.colors.primary}}` or conditional
 *      `{{#$design}}…{{/$design}}`. `null` when no design is active.
 *   2. Body transformer — appends a `<style data-design-kit="root">`
 *      block with the emitted `toCssVars` output. The transform runs
 *      AFTER the engine renders the body; the block ends up at the end
 *      of the document so it wins the cascade over any earlier `:root`
 *      declaration. Templates that want to override should emit their
 *      own `:root` inside the body as the *last* `<style>` block, or
 *      use `var(--foo, fallback)` for per-property overrides.
 *
 * Design source priority (see `loadActiveDesign`):
 *   1. `overrideDesign` option         — runtime force from the caller
 *   2. `frontmatter.forceDesign`       — template author force
 *   3. Workspace `_design/active.txt` → `_design/<slug>.md`
 *   4. Workspace root `DESIGN.md`
 *   5. `frontmatter.design` (fallback hint)
 *
 * All refs go through `DesignSourceRegistry` — schemes (`dk:`, `ws:`,
 * `kit:`, plus any registered by apps) dispatch to the appropriate
 * resolver. Bare paths fall back to a workspace-fs read.
 *
 * Both pieces are skipped cleanly when no design is found — the
 * extension adds `$design: null` to the context (so
 * `{{#$design}}…{{/$design}}` sections render empty) and returns the
 * body unchanged.
 */

import { toCssVars } from "@agstudio/design-kit"
import type { ContextExtension } from "@canvakit/core"
import { loadActiveDesign } from "./active-design.js"
import { type DesignSourceRegistry } from "./registry.js"

export interface DesignkitExtensionOptions {
  /** Skip the `<style>` append — useful when the caller already emits
   *  the CSS vars in a parent shell. */
  skipStylePrepend?: boolean
  /**
   * Auto-import font families referenced in the active design's
   * typography tokens via Google Fonts. Default true. Set false if the
   * caller injects their own font CSS / hosts fonts elsewhere.
   */
  loadGoogleFonts?: boolean
  /**
   * Runtime override — highest-priority design ref. Bypasses workspace
   * selection entirely. Accepts the same scheme-prefixed refs as
   * `frontmatter.design` / `forceDesign` (`dk:<preset>`, `ws:<path>`,
   * `kit:<slug>`, or a back-compat workspace path).
   *
   * Use case: `renderCanvas({ designOverride: "dk:neon-grid" })` — the
   * caller forces a specific design for one render without touching the
   * guild's active kit.
   */
  overrideDesign?: string
  /**
   * Custom design source registry. Defaults to the singleton with the
   * three built-in schemes (`dk:`, `ws:`, `kit:`). Apps that add
   * custom schemes (`db:`, `npm:`, `https:`) can pass their own
   * registry instance for isolation.
   */
  registry?: DesignSourceRegistry
}

/**
 * System / generic font keywords that don't need importing. Anything
 * else found in a `family` token is treated as a real font name and
 * gets requested from Google Fonts.
 */
const SYSTEM_FONT_KEYWORDS = new Set(
  [
    "system-ui",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
    "ui-rounded",
    "sans-serif",
    "serif",
    "monospace",
    "cursive",
    "fantasy",
    "math",
    "emoji",
    "fangsong",
    "-apple-system",
    "blinkmacsystemfont",
    "segoe ui",
    "helvetica",
    "helvetica neue",
    "arial",
    "tahoma",
    "verdana",
    "times",
    "times new roman",
    "georgia",
    "courier",
    "courier new",
    "menlo",
    "monaco",
    "consolas",
    "sfmono-regular",
  ].map(s => s.toLowerCase())
)

/** Extract every `family` value reachable under `tokens.typography`. */
function collectFontFamilies(tokens: unknown): string[] {
  const out: string[] = []
  if (!tokens || typeof tokens !== "object") return out
  const typo = (tokens as { typography?: unknown }).typography
  if (!typo || typeof typo !== "object") return out
  for (const value of Object.values(typo as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue
    const family = (value as { family?: unknown }).family
    if (typeof family === "string") out.push(family)
  }
  return out
}

/**
 * Pull the importable font names out of the typography tokens. Each
 * `family` is a CSS font-family list (`"Fraunces, serif"`); we take
 * the first entry, strip quotes, and skip any entry that's a system
 * keyword. Returns deduped, original-cased names — Google Fonts is
 * case-insensitive on the URL but case-aware in the rendered CSS.
 */
function extractImportableFonts(tokens: unknown): string[] {
  const families = collectFontFamilies(tokens)
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of families) {
    const first = raw.split(",")[0]?.trim()
    if (!first) continue
    const unquoted = first.replace(/^["']+|["']+$/g, "").trim()
    if (!unquoted) continue
    if (SYSTEM_FONT_KEYWORDS.has(unquoted.toLowerCase())) continue
    if (seen.has(unquoted)) continue
    seen.add(unquoted)
    out.push(unquoted)
  }
  return out
}

/**
 * Build the Google Fonts URL for a set of family names. Each family
 * appears as a `&family=Name+With+Spaces:wght@400;500;600;700` segment
 * — we request a sensible weight range so headings + body + emphasis
 * all resolve without a second roundtrip.
 */
function buildGoogleFontsUrl(families: string[]): string | null {
  if (families.length === 0) return null
  // Google Fonts expects spaces as `+` (not `%20`, not `%2B`). Family
  // names are typically alphanumeric + spaces; skip encodeURIComponent
  // to avoid double-encoding the literal `+` into `%2B`.
  const segments = families.map(
    f => `family=${f.replace(/\s+/g, "+")}:wght@400;500;600;700`
  )
  return `https://fonts.googleapis.com/css2?${segments.join("&")}&display=swap`
}

export function designkitExtension(
  options: DesignkitExtensionOptions = {}
): ContextExtension {
  const loadGoogleFonts = options.loadGoogleFonts ?? true
  return async ({ filesystem, frontmatter }) => {
    const hint =
      typeof frontmatter.design === "string" ? frontmatter.design : undefined
    const forceDesign =
      typeof frontmatter.forceDesign === "string"
        ? frontmatter.forceDesign
        : undefined
    const artifact = await loadActiveDesign(filesystem, {
      overrideDesign: options.overrideDesign,
      forceDesign,
      hint,
      registry: options.registry,
    })
    if (!artifact) {
      return { contextAdditions: { $design: null } }
    }
    const tokens = artifact.tokens
    if (options.skipStylePrepend) {
      return { contextAdditions: { $design: tokens } }
    }
    let css: string
    try {
      css = toCssVars(tokens)
    } catch (err) {
      console.warn(
        `[canvakit-designkit] Failed to emit CSS vars: ${
          err instanceof Error ? err.message : String(err)
        }`
      )
      return { contextAdditions: { $design: tokens } }
    }
    const styleBlock = `<style data-design-kit="root">\n${css}\n</style>`

    let fontLinkBlock = ""
    if (loadGoogleFonts) {
      // Prefer artifact-supplied explicit fonts; otherwise auto-detect
      // from typography tokens.
      const families =
        artifact.fonts && artifact.fonts.length > 0
          ? artifact.fonts.map(f => f.family)
          : extractImportableFonts(tokens)
      const url = buildGoogleFontsUrl(families)
      if (url) {
        fontLinkBlock = [
          `<link rel="preconnect" href="https://fonts.googleapis.com">`,
          `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>`,
          `<link rel="stylesheet" href="${url}" data-design-kit="fonts">`,
        ].join("\n")
      }
    }

    const trailing = fontLinkBlock
      ? `${fontLinkBlock}\n${styleBlock}`
      : styleBlock

    return {
      contextAdditions: { $design: tokens },
      // Append after the body so the injected :root beats any earlier
      // :root declaration inside the template by CSS cascade order.
      transformBody: body => `${body}\n${trailing}`,
    }
  }
}
