/**
 * `tailwindBridgeExtension` — canvakit extension that styles the
 * rendered canvas body with designkit-token-aware Tailwind utilities.
 *
 * Two modes (default `compile`):
 *
 *   - `mode: "compile"` (default) — compile the Tailwind utilities
 *     ACTUALLY used in the rendered body into a single inline
 *     `<style>` block, server-side, via the Tailwind v4 engine
 *     (`@tailwindcss/node` + `@tailwindcss/oxide`, already in the
 *     monorepo). No external `<script src="cdn.tailwindcss.com">`, no
 *     runtime `eval`/JIT. This is the only mode that works inside an
 *     MCP-App sandboxed iframe under a strict CSP (which forbids both
 *     external scripts and `unsafe-eval`). The inline `<style>` also
 *     styles standalone (Chrome / file://) — one render, both targets.
 *
 *   - `mode: "cdn"` — legacy: inject the Tailwind v3 Play CDN script +
 *     an inline `tailwind.config`. Only for CSP-free previews (e.g. the
 *     local web preview). Blocked under the MCP-App CSP.
 *
 * Composes with `designkitExtension`:
 *   - `designkitExtension()` emits `:root { --color-*: ...; }` (CSS
 *     vars from the active DESIGN.md).
 *   - This extension maps named utilities (`bg-primary`, `text-ink`,
 *     `font-heading`, `p-md`, `rounded-lg`, `shadow-md`) onto those
 *     same CSS vars.
 *
 * Token wiring (compile mode): the v3 `theme.extend` shape below is
 * translated into a Tailwind v4 `@theme inline { ... }` block. `inline`
 * means each generated utility INLINES its value (the
 * `var(--color-primary, var(--color-accent, #6366f1))` fallback chain)
 * rather than referencing a compiler-emitted `:root` variable — so the
 * utilities resolve directly against the runtime `--color-*` vars that
 * `designkitExtension` emits, with the same graceful fallbacks. Any
 * self-referential `:root` declarations the engine would emit for these
 * tokens are stripped (they would otherwise be CSS cycles); the inline
 * utilities carry the full fallback chain, so nothing is lost.
 *
 * Templates remain free to:
 *   - Use raw inline `style="background: var(--color-surface)"` —
 *     CSS vars are always available.
 *   - Use their own `<style>` blocks — fully supported, no conflict.
 *   - Mix Tailwind utilities and inline styles arbitrarily — inline
 *     style wins per CSS specificity.
 *   - Re-scope tokens locally via `.my-scope { --color-primary: ...; }`
 *     to retheme a subtree.
 *
 * Order matters: this extension's `transformBody` runs after the body
 * is rendered. The injected `<style>` is placed inside `<head>` (just
 * before `</head>` when the render carries a document shell; a bare
 * fragment falls back to an append), so it never lands after `</html>`.
 */

import { createRequire } from "node:module"
import { dirname } from "node:path"
import type { ContextExtension } from "@canvakit/core"

export interface TailwindBridgeExtensionOptions {
  /**
   * Styling strategy. Default `"compile"` (CSP-safe, no CDN/eval).
   * Use `"cdn"` only for CSP-free previews.
   */
  mode?: "cdn" | "compile"

  /**
   * Override the Tailwind CDN URL. Default is the official v3 CDN.
   * Pin to a specific version in production for reproducibility.
   * Only used in `mode: "cdn"`.
   */
  cdnUrl?: string

  /**
   * Extra Tailwind config to merge into the default theme extension.
   * Stringified verbatim into the body, so callers should provide a
   * JSON-safe object — values that need to be JS expressions (like
   * `var(--foo)`) should be string literals; the CDN's `tailwind.config`
   * accepts strings for color/font/spacing values.
   *
   * In `mode: "compile"` this v3 `theme.extend` shape is translated to a
   * Tailwind v4 `@theme inline` block (see `themeExtendToThemeCss`).
   */
  themeExtend?: Record<string, unknown>

  /**
   * Compat escape hatch for callers that already author their theme in
   * Tailwind v4 CSS form. When provided (`mode: "compile"` only), this
   * raw CSS is used verbatim as the body of the `@theme inline { … }`
   * block instead of translating `themeExtend`. Lets a v4-native caller
   * pass `@theme`-style declarations directly without going through the
   * v3 object shape.
   */
  themeCss?: string
}

/**
 * Default theme extension. Maps the canonical designkit token shape
 * (see `packages/design-kit/src/css.ts` — singularised flatten) to
 * Tailwind utility names.
 *
 * Token names match `toCssVars` output exactly:
 *   - colors.<key>          → `--color-<key>`
 *   - typography.<k>.family → `--font-<k>-family`
 *   - spacing.<key>         → `--spacing-<key>`
 *   - rounded.<key>         → `--rounded-<key>`
 *   - shadows.<key>         → `--shadow-<key>`
 *
 * Brand-color utilities (`primary`/`accent`) chain fallbacks so a
 * template using `text-primary` still themes correctly whether the
 * design emits `--color-primary`, `--color-accent`, or neither —
 * many DESIGN.md presets pick one or the other as the brand colour
 * (e.g. Anthropic-style kits use `accent` exclusively).
 *
 * Body fonts chain `--font-body-family` → `--font-body-md-family`
 * (legacy nested shape) so kits in either convention still render.
 */
const DEFAULT_THEME_EXTEND = {
  colors: {
    // Brand colour — accept either token name. Designs that ship
    // `--color-primary` win first; otherwise fall back to `--color-accent`,
    // then a Tailwind-indigo default.
    primary: "var(--color-primary, var(--color-accent, #6366f1))",
    secondary: "var(--color-secondary, var(--color-accent-alt, #64748b))",
    accent: "var(--color-accent, var(--color-primary, #ec4899))",
    "accent-alt": "var(--color-accent-alt, var(--color-accent, #f97316))",
    background: "var(--color-background, #ffffff)",
    surface: "var(--color-surface, var(--color-background, #ffffff))",
    "surface-raised":
      "var(--color-surface-raised, var(--color-surface, #ffffff))",
    "surface-muted":
      "var(--color-surface-muted, var(--color-surface, #f8fafc))",
    ink: "var(--color-ink, #0f172a)",
    "ink-muted": "var(--color-ink-muted, #64748b)",
    border: "var(--color-border, #e2e8f0)",
    link: "var(--color-link, var(--color-accent, #2563eb))",
    success: "var(--color-success, #10b981)",
    warning: "var(--color-warning, #f59e0b)",
    danger: "var(--color-danger, #ef4444)",
    focus: "var(--color-focus, #3898ec)",
  },
  fontFamily: {
    // Heading — try h1 first (most kits use h1.family), then body.
    heading:
      "var(--font-h1-family, var(--font-heading-family, var(--font-body-family, ui-sans-serif, system-ui, sans-serif)))",
    // Body — `typography.body.family` → `--font-body-family`. Legacy
    // nested kits (`typography.body.md.family`) emit `--font-body-md-family`.
    body: "var(--font-body-family, var(--font-body-md-family, ui-sans-serif, system-ui, sans-serif))",
    // Mono / code — designkit convention uses `code.*`, some kits ship `mono.*`.
    mono: "var(--font-code-family, var(--font-mono-family, ui-monospace, SFMono-Regular, monospace))",
  },
  spacing: {
    xs: "var(--spacing-xs, 0.25rem)",
    sm: "var(--spacing-sm, 0.5rem)",
    md: "var(--spacing-md, 1rem)",
    lg: "var(--spacing-lg, 1.5rem)",
    xl: "var(--spacing-xl, 2rem)",
    "2xl": "var(--spacing-2xl, 3rem)",
  },
  borderRadius: {
    sm: "var(--rounded-sm, 0.25rem)",
    md: "var(--rounded-md, 0.5rem)",
    lg: "var(--rounded-lg, 0.75rem)",
    xl: "var(--rounded-xl, 1rem)",
    full: "var(--rounded-full, 9999px)",
  },
  boxShadow: {
    sm: "var(--shadow-sm, 0 1px 2px 0 rgb(0 0 0 / 0.05))",
    md: "var(--shadow-md, 0 4px 6px -1px rgb(0 0 0 / 0.1))",
    lg: "var(--shadow-lg, 0 10px 15px -3px rgb(0 0 0 / 0.1))",
  },
} as const

const DEFAULT_CDN_URL = "https://cdn.tailwindcss.com"

/**
 * Stringify the theme.extend object as a JS literal that's valid
 * inside `tailwind.config = { ... }`. We can't just `JSON.stringify`
 * because the values contain CSS expressions like `var(--color-x)`
 * that should pass through as plain strings — JSON.stringify already
 * handles that correctly, so it's actually fine here. But we strip
 * the outer braces and assemble the wrapper ourselves so the script
 * stays readable.
 */
function buildConfigScript(themeExtend: Record<string, unknown>): string {
  const json = JSON.stringify(themeExtend, null, 2)
  return [
    "<script>",
    "  tailwind.config = {",
    `    theme: { extend: ${json.replace(/\n/g, "\n    ")} },`,
    "  }",
    "</script>",
  ].join("\n")
}

// ── Compile mode (server-side, CSP-safe) ────────────────────────────────────

/**
 * Map a v3 `theme.extend` group to the Tailwind v4 `@theme` namespace
 * prefix. The prefix drives the generated utility name:
 *   `--color-<k>`  → `bg-<k>` / `text-<k>` / `border-<k>` …
 *   `--font-<k>`   → `font-<k>`
 *   `--spacing-<k>`→ `p-<k>` / `m-<k>` / `gap-<k>` …
 *   `--radius-<k>` → `rounded-<k>`
 *   `--shadow-<k>` → `shadow-<k>`
 */
const V3_GROUP_TO_V4_NAMESPACE: Record<string, string> = {
  colors: "--color-",
  fontFamily: "--font-",
  spacing: "--spacing-",
  borderRadius: "--radius-",
  boxShadow: "--shadow-",
}

/**
 * Translate the v3 `theme.extend` object into the body of a Tailwind v4
 * `@theme inline { … }` block. Each `<group>.<key> = <value>` becomes a
 * `--<namespace><key>: <value>;` declaration. The VALUE is kept verbatim
 * — our defaults are `var(--color-primary, var(--color-accent, #…))`
 * fallback chains pointing at the runtime CSS vars `designkitExtension`
 * emits, and `@theme inline` inlines that chain into each utility.
 *
 * Unknown groups are ignored (forward-compatible). A caller already on
 * the v4 shape can bypass this entirely via `options.themeCss`.
 */
function themeExtendToThemeCss(themeExtend: Record<string, unknown>): string {
  const decls: string[] = []
  for (const [group, ns] of Object.entries(V3_GROUP_TO_V4_NAMESPACE)) {
    const entries = themeExtend[group]
    if (!entries || typeof entries !== "object") continue
    for (const [key, value] of Object.entries(
      entries as Record<string, unknown>
    )) {
      if (typeof value !== "string") continue
      decls.push(`  ${ns}${key}: ${value};`)
    }
  }
  return decls.join("\n")
}

/**
 * Tailwind's default size scale (the v4 `--container-*` named scale, e.g.
 * `lg → 32rem`). Re-emitted into the sizing namespaces below to UNDO an
 * unwanted collision: the designkit spacing tokens are mapped into the v4
 * `--spacing-*` namespace (so `p-lg`/`m-lg`/`gap-lg` theme correctly), but
 * in v4 that *same* `--spacing-*` namespace also feeds the sizing utilities
 * (`max-w-*`, `w-*`, `min-w-*`, `h-*`, …) for named keys — and takes
 * precedence over `--container-*`. So `--spacing-lg` (1.5rem) would shadow
 * `max-w-lg` (32rem) and render cards far too narrow. Re-declaring the size
 * scale in the higher-precedence sizing namespaces restores stock behaviour
 * for size utilities while leaving `--spacing-*` to drive padding/margin/gap.
 */
const STANDARD_SIZE_SCALE: Record<string, string> = {
  "3xs": "16rem",
  "2xs": "18rem",
  xs: "20rem",
  sm: "24rem",
  md: "28rem",
  lg: "32rem",
  xl: "36rem",
  "2xl": "42rem",
  "3xl": "48rem",
  "4xl": "56rem",
  "5xl": "64rem",
  "6xl": "72rem",
  "7xl": "80rem",
}

/**
 * v4 sizing namespaces that otherwise fall back to `--spacing-*` for named
 * keys. Re-declaring the standard scale here wins over the designkit spacing
 * tokens (namespace precedence, independent of source order), so a named
 * size utility (`max-w-lg`, `w-lg`, …) resolves to Tailwind's standard value
 * instead of a designkit spacing token. `--container-*` is the canonical
 * source for `max-w-*`; the rest pin width/height utilities to the same scale.
 */
const SIZE_NAMESPACES = [
  "--container-",
  "--width-",
  "--min-width-",
  "--max-width-",
  "--height-",
  "--min-height-",
  "--max-height-",
] as const

/**
 * Standard size-scale declarations for the sizing namespaces. Emitted FIRST
 * in the `@theme` block so a v4-native caller's `themeCss` can still override
 * any specific key (same-namespace, later-wins).
 */
function buildStandardSizingCss(): string {
  const decls: string[] = []
  for (const ns of SIZE_NAMESPACES) {
    for (const [key, value] of Object.entries(STANDARD_SIZE_SCALE)) {
      decls.push(`  ${ns}${key}: ${value};`)
    }
  }
  return decls.join("\n")
}

/** Build the full Tailwind v4 entry CSS (reset + utilities + theme). */
function buildEntryCss(themeCss: string): string {
  return `@import "tailwindcss";\n@theme inline {\n${buildStandardSizingCss()}\n${themeCss}\n}\n`
}

/**
 * Inject `trailing` HTML into the document `<head>` rather than after the
 * body / `</html>`. Prefer just before `</head>`; else right after the
 * `<head …>` open tag; else before `<body …>`; else — a bare fragment
 * with no document shell — append. Keeps the injected `<style>` / CDN
 * `<script>` inside the document rather than after `</html>` (which
 * forces quirks mode / can be dropped by non-browser renderers). The
 * append fallback for fragments matches the pre-fix behaviour so raw
 * body snippets keep styling standalone.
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
  return `${body}\n${trailing}`
}

/**
 * Extract candidate utility class names from a rendered HTML body.
 * Reads every `class="…"` / `class='…'` (and `className`) attribute and
 * splits on whitespace. Unknown candidates are ignored by the engine, so
 * over-collecting is harmless.
 */
function extractClasses(html: string): string[] {
  const out = new Set<string>()
  const re = /class(?:Name)?\s*=\s*("([^"]*)"|'([^']*)')/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const raw = m[2] ?? m[3] ?? ""
    for (const tok of raw.split(/\s+/)) {
      if (tok) out.add(tok)
    }
  }
  return [...out]
}

/**
 * Strip self-referential `:root`/`:host` custom-property declarations the
 * v4 engine emits for our `@theme inline` tokens (e.g.
 * `--color-primary: var(--color-primary, …)`). Left in place these are CSS
 * cycles → the property computes to guaranteed-invalid. The generated
 * utilities already inline the full fallback chain and resolve directly
 * against designkit's runtime vars, so removing the cyclic declarations
 * loses nothing and keeps the output free of invalid CSS regardless of
 * stylesheet ordering. Tailwind's own non-cyclic theme vars (`--spacing`,
 * `--font-sans`, …) are untouched.
 */
function stripSelfReferentialRootDecls(css: string): string {
  return css.replace(
    /^[ \t]*--([a-z0-9-]+):\s*var\(\s*--\1[\s,)][^;]*;[ \t]*\r?\n?/gim,
    ""
  )
}

/**
 * Cache of compiled Tailwind design systems, keyed by entry CSS. Compiling
 * (parsing all of Tailwind + theme) is the expensive step; `build(candidates)`
 * is cheap, so we compile once per distinct theme and reuse the `build` fn
 * across renders.
 */
const _compileCache = new Map<
  string,
  Promise<(candidates: string[]) => string>
>()

async function getBuild(
  entryCss: string
): Promise<(candidates: string[]) => string> {
  let cached = _compileCache.get(entryCss)
  if (!cached) {
    cached = (async () => {
      const { compile } = await import("@tailwindcss/node")
      const require = createRequire(import.meta.url)
      // Resolve the tailwindcss package dir as the compile base so
      // `@import "tailwindcss"` resolves to its bundled CSS.
      const base = dirname(require.resolve("tailwindcss/package.json"))
      const { build } = await compile(entryCss, {
        base,
        onDependency: () => {},
      })
      return build
    })()
    _compileCache.set(entryCss, cached)
  }
  return cached
}

export function tailwindBridgeExtension(
  options: TailwindBridgeExtensionOptions = {}
): ContextExtension {
  const mode = options.mode ?? "compile"
  const themeExtend = (options.themeExtend ?? DEFAULT_THEME_EXTEND) as Record<
    string,
    unknown
  >

  // ── CDN mode (legacy, CSP-free previews only) ──────────────────────────
  if (mode === "cdn") {
    const cdnUrl = options.cdnUrl ?? DEFAULT_CDN_URL
    const configScript = buildConfigScript(themeExtend)
    const cdnScript = `<script src="${cdnUrl}"></script>`
    return async () => ({
      contextAdditions: {},
      transformBody: body => injectIntoHead(body, `${cdnScript}\n${configScript}`),
    })
  }

  // ── Compile mode (default, CSP-safe inline <style>) ────────────────────
  const themeCss = options.themeCss ?? themeExtendToThemeCss(themeExtend)
  const entryCss = buildEntryCss(themeCss)

  return async () => ({
    contextAdditions: {},
    transformBody: async body => {
      try {
        const build = await getBuild(entryCss)
        const candidates = extractClasses(body)
        const compiled = stripSelfReferentialRootDecls(build(candidates))
        return injectIntoHead(
          body,
          `<style data-canvakit-tailwind="compiled">\n${compiled}\n</style>`
        )
      } catch (err) {
        // Never break a render on a compile failure — fall back to the CDN
        // script (best-effort; works standalone, blocked under CSP) and warn.
        console.warn(
          `[canvakit-designkit] Tailwind compile failed, falling back to CDN: ${
            err instanceof Error ? err.message : String(err)
          }`
        )
        const cdnUrl = options.cdnUrl ?? DEFAULT_CDN_URL
        const configScript = buildConfigScript(themeExtend)
        return injectIntoHead(
          body,
          `<script src="${cdnUrl}"></script>\n${configScript}`
        )
      }
    },
  })
}
