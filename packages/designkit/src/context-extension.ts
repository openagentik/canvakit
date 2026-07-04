/**
 * `designkitExtension` — plug into canvakit's `render({ extensions })`.
 *
 * Contributes two things to a render:
 *   1. `$design` context root — flattened design tokens so templates
 *      can reference `{{$design.colors.primary}}` or conditional
 *      `{{#$design}}…{{/$design}}`. `null` when no design is active.
 *   2. Body transformer — injects a `<style data-design-kit="root">`
 *      block with the emitted `toCssVars` output (plus, in `fonts:
 *      "embed"` mode, inlined `@font-face` blocks) into the document
 *      `<head>` — just before `</head>` when present, so it lands after
 *      any template `<head>` styles but still inside `<head>` and wins
 *      the cascade over template defaults, and never after `</html>`
 *      (which forces quirks mode / can be dropped by non-browser
 *      renderers). Bare fragments with no `<head>` fall back to a
 *      prepend. Templates that want to override should use
 *      `var(--foo, fallback)` for per-property overrides.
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
import type { ContextExtension, FilesystemLike } from "@canvakit/core"
import { loadActiveDesign } from "./active-design.js"
import { type DesignArtifact, type DesignSourceRegistry } from "./registry.js"

/**
 * How font faces referenced by the active design are emitted:
 *   - `"link"`  — Google Fonts `<link rel=stylesheet>` (served deployments,
 *                 the historical default).
 *   - `"embed"` — self-contained `@font-face` blocks with `data:` URI `src`,
 *                 inlined into the injected `<style>` so the render carries
 *                 its own fonts (no network, CSP-safe, offline / PDF export).
 *   - `"none"`  — emit no font CSS at all.
 */
export type FontMode = "link" | "embed" | "none"

export interface DesignkitExtensionOptions {
  /** Skip the `<style>` append — useful when the caller already emits
   *  the CSS vars in a parent shell. */
  skipStylePrepend?: boolean
  /**
   * Auto-import font families referenced in the active design's
   * typography tokens via Google Fonts. Default true. Set false if the
   * caller injects their own font CSS / hosts fonts elsewhere.
   *
   * Superseded by `fonts` when that option is set — kept for back-compat
   * (unset `fonts` ⇒ `loadGoogleFonts` true maps to `"link"`, false to
   * `"none"`).
   */
  loadGoogleFonts?: boolean
  /**
   * Font emission strategy. When set, takes precedence over
   * `loadGoogleFonts`. Default (unset): derived from `loadGoogleFonts`
   * so existing served deployments are unchanged (`"link"`).
   */
  fonts?: FontMode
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

/** Default weight axis when a face declares no explicit `weights`. */
const DEFAULT_FONT_WEIGHTS = [400, 500, 600, 700] as const

/**
 * A family + the union of weights requested for it. Weights are sorted
 * ascending and deduped so the `:wght@…` axis is deterministic.
 */
interface FamilyRequest {
  family: string
  weights: number[]
}

/**
 * Build the Google Fonts URL for a set of family requests. Each family
 * appears as a `&family=Name+With+Spaces:wght@400;500;…` segment — the
 * weight axis is the union of requested weights per family (falling back
 * to a sensible default range when a face declares none), so headings +
 * body + emphasis all resolve without a second roundtrip.
 */
function buildGoogleFontsUrl(requests: FamilyRequest[]): string | null {
  if (requests.length === 0) return null
  // Google Fonts expects spaces as `+` (not `%20`, not `%2B`). Family
  // names are typically alphanumeric + spaces; skip encodeURIComponent
  // to avoid double-encoding the literal `+` into `%2B`.
  const segments = requests.map(r => {
    const axis = (r.weights.length > 0 ? r.weights : [...DEFAULT_FONT_WEIGHTS])
      .slice()
      .sort((a, b) => a - b)
      .join(";")
    return `family=${r.family.replace(/\s+/g, "+")}:wght@${axis}`
  })
  return `https://fonts.googleapis.com/css2?${segments.join("&")}&display=swap`
}

/**
 * Resolve the list of `FamilyRequest`s to import. Prefer the artifact's
 * explicit `fonts[]` (carrying per-face `weights`); otherwise auto-detect
 * bare family names from typography tokens (no weight info → default set).
 */
function resolveFamilyRequests(
  artifact: DesignArtifact,
  tokens: unknown
): FamilyRequest[] {
  if (artifact.fonts && artifact.fonts.length > 0) {
    const byFamily = new Map<string, Set<number>>()
    for (const face of artifact.fonts) {
      const weights = byFamily.get(face.family) ?? new Set<number>()
      for (const w of face.weights ?? []) weights.add(w)
      byFamily.set(face.family, weights)
    }
    return [...byFamily.entries()].map(([family, weights]) => ({
      family,
      weights: [...weights],
    }))
  }
  return extractImportableFonts(tokens).map(family => ({ family, weights: [] }))
}

/**
 * Portable Uint8Array → base64. The designkit package targets the
 * browser too, so we can't assume Node's `Buffer`. Prefer `Buffer` when
 * present (Node), fall back to `btoa` over a binary string (browsers),
 * and as a last resort hand-roll the encoding — never throw.
 */
function bytesToBase64(bytes: Uint8Array): string {
  const maybeBuffer = (
    globalThis as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } }
  ).Buffer
  if (maybeBuffer) {
    return maybeBuffer.from(bytes).toString("base64")
  }
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  const maybeBtoa = (globalThis as { btoa?: (s: string) => string }).btoa
  if (maybeBtoa) return maybeBtoa(binary)
  return manualBase64(binary)
}

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Last-resort base64 over a binary string, for runtimes with neither
 *  `Buffer` nor `btoa`. */
function manualBase64(binary: string): string {
  let out = ""
  for (let i = 0; i < binary.length; i += 3) {
    const b0 = binary.charCodeAt(i)
    const b1 = i + 1 < binary.length ? binary.charCodeAt(i + 1) : 0
    const b2 = i + 2 < binary.length ? binary.charCodeAt(i + 2) : 0
    out += BASE64_ALPHABET[b0 >> 2]
    out += BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]
    out +=
      i + 1 < binary.length ? BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : "="
    out += i + 2 < binary.length ? BASE64_ALPHABET[b2 & 0x3f] : "="
  }
  return out
}

/**
 * Map a font-file extension to the CSS `@font-face` `format()` hint (and
 * the `data:` MIME subtype). Unknown extensions return `null` — the face
 * is skipped rather than emitting an unusable `src`.
 */
function fontFormatFromHref(
  href: string
): { format: string; mime: string } | null {
  const clean = href.split(/[?#]/)[0] ?? href
  const ext = clean.slice(clean.lastIndexOf(".") + 1).toLowerCase()
  switch (ext) {
    case "woff2":
      return { format: "woff2", mime: "font/woff2" }
    case "woff":
      return { format: "woff", mime: "font/woff" }
    case "ttf":
      return { format: "truetype", mime: "font/ttf" }
    case "otf":
      return { format: "opentype", mime: "font/otf" }
    default:
      return null
  }
}

/**
 * Build the embedded `@font-face` CSS for the artifact's `fonts[]`. Each
 * face yields one `@font-face` per weight (default `[400]` when absent).
 * A `data:` href is used verbatim; a path/URL href is read via the
 * filesystem, base64-embedded. Read failures `console.warn` once and skip
 * that face — the extension MUST never break a render.
 */
async function buildEmbeddedFontFaces(
  artifact: DesignArtifact,
  fs: FilesystemLike
): Promise<string> {
  if (!artifact.fonts || artifact.fonts.length === 0) return ""
  const blocks: string[] = []
  for (const face of artifact.fonts) {
    if (!face.href) continue
    const weights = face.weights && face.weights.length > 0 ? face.weights : [400]
    let src: string
    if (face.href.startsWith("data:")) {
      src = `url(${face.href})`
    } else {
      const fmt = fontFormatFromHref(face.href)
      if (!fmt) {
        console.warn(
          `[canvakit-designkit] Cannot embed font "${face.family}" — unsupported extension in href "${face.href}". Skipping.`
        )
        continue
      }
      let bytes: Uint8Array
      try {
        const path = face.href.replace(/^\/+/, "")
        const raw = await fs.readFile(path)
        bytes =
          typeof raw === "string" ? new TextEncoder().encode(raw) : raw
      } catch (err) {
        console.warn(
          `[canvakit-designkit] Failed to embed font "${face.family}" from "${face.href}": ${
            err instanceof Error ? err.message : String(err)
          }. Skipping.`
        )
        continue
      }
      src = `url(data:${fmt.mime};base64,${bytesToBase64(bytes)}) format('${fmt.format}')`
    }
    for (const weight of weights) {
      blocks.push(
        [
          "@font-face {",
          `  font-family: '${face.family}';`,
          `  font-weight: ${weight};`,
          "  font-style: normal;",
          "  font-display: swap;",
          `  src: ${src};`,
          "}",
        ].join("\n")
      )
    }
  }
  return blocks.join("\n")
}

/**
 * Inject `trailing` HTML into the document `<head>` rather than after the
 * body. Prefer just before `</head>` (so the bridge `:root` / `@font-face`
 * lands after any template `<head>` styles but still inside `<head>`,
 * reliably winning the cascade over template defaults); else right after
 * the `<head …>` open tag; else before the `<body …>` tag; else, for a
 * bare fragment with no document shell, prepend. This keeps the injected
 * CSS out of after-`</html>` territory, which forces quirks mode and can
 * be dropped by non-browser renderers.
 */
function injectIntoHead(body: string, trailing: string): string {
  const closeHead = body.search(/<\/head\s*>/i)
  if (closeHead >= 0) {
    return `${body.slice(0, closeHead)}${trailing}\n${body.slice(closeHead)}`
  }
  const openHead = body.match(/<head\b[^>]*>/i)
  if (openHead && openHead.index !== undefined) {
    const at = openHead.index + openHead[0].length
    return `${body.slice(0, at)}\n${trailing}${body.slice(at)}`
  }
  const openBody = body.match(/<body\b[^>]*>/i)
  if (openBody && openBody.index !== undefined) {
    return `${body.slice(0, openBody.index)}${trailing}\n${body.slice(openBody.index)}`
  }
  return `${trailing}\n${body}`
}

/**
 * Resolve the effective font mode. Explicit `options.fonts` wins; else
 * derive from the legacy `loadGoogleFonts` flag (true ⇒ `"link"`, the
 * historical default; false ⇒ `"none"`).
 */
function resolveFontMode(options: DesignkitExtensionOptions): FontMode {
  if (options.fonts) return options.fonts
  return (options.loadGoogleFonts ?? true) ? "link" : "none"
}

export function designkitExtension(
  options: DesignkitExtensionOptions = {}
): ContextExtension {
  const fontMode = resolveFontMode(options)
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

    // `embed` mode inlines `@font-face` blocks BEFORE the `:root` vars in
    // the same `<style>` so the render is fully self-contained (no
    // external `<link>`). `link`/`none` leave the style block font-free.
    const fontFaces =
      fontMode === "embed"
        ? await buildEmbeddedFontFaces(artifact, filesystem)
        : ""
    const styleBody = fontFaces ? `${fontFaces}\n${css}` : css
    const styleBlock = `<style data-design-kit="root">\n${styleBody}\n</style>`

    // `link` mode emits Google Fonts `<link>` tags; honours per-face
    // weights via the artifact's `fonts[]` (Fix 6).
    let fontLinkBlock = ""
    if (fontMode === "link") {
      const url = buildGoogleFontsUrl(resolveFamilyRequests(artifact, tokens))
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
      // Inject into `<head>` (just before `</head>` when present) so the
      // bridge `:root` / `@font-face` lands after any template `<head>`
      // styles but still inside `<head>` — reliably winning the cascade
      // over template defaults, and never after `</html>` (which forces
      // quirks mode / can be dropped by non-browser renderers). Bare
      // fragments with no `<head>` fall back to a prepend.
      transformBody: body => injectIntoHead(body, trailing),
    }
  }
}
