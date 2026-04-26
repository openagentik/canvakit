/**
 * `tailwindBridgeExtension` — canvakit extension that wires Tailwind
 * CDN + a designkit-token-aware Tailwind config into the rendered
 * canvas body.
 *
 * Composes with `designkitExtension`:
 *   - `designkitExtension()` emits `:root { --color-*: ...; }` (CSS
 *     vars from the active DESIGN.md).
 *   - `tailwindBridgeExtension()` adds the Tailwind v3 CDN script + a
 *     theme config that maps named utilities (`bg-primary`,
 *     `text-ink`, `font-heading`) onto those same CSS vars.
 *
 * Use either alone or both together — they don't coordinate
 * directly. The Tailwind config falls back to a sensible default if
 * the corresponding CSS var isn't emitted (no active design), so
 * templates render reasonably even without designkit wired up.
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
 * is rendered, so the injected Tailwind script + config land at the
 * end of the body. The browser's HTML parser handles `<script>` /
 * `<style>` anywhere in the body.
 */

import type { ContextExtension } from "@canvakit/core"

export interface TailwindBridgeExtensionOptions {
  /**
   * Override the Tailwind CDN URL. Default is the official v3 CDN.
   * Pin to a specific version in production for reproducibility.
   */
  cdnUrl?: string

  /**
   * Extra Tailwind config to merge into the default theme extension.
   * Stringified verbatim into the body, so callers should provide a
   * JSON-safe object — values that need to be JS expressions (like
   * `var(--foo)`) should be string literals; the CDN's `tailwind.config`
   * accepts strings for color/font/spacing values.
   */
  themeExtend?: Record<string, unknown>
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

export function tailwindBridgeExtension(
  options: TailwindBridgeExtensionOptions = {}
): ContextExtension {
  const cdnUrl = options.cdnUrl ?? DEFAULT_CDN_URL
  const themeExtend = options.themeExtend ?? DEFAULT_THEME_EXTEND
  const configScript = buildConfigScript(themeExtend as Record<string, unknown>)
  const cdnScript = `<script src="${cdnUrl}"></script>`

  return async () => {
    return {
      // No context additions — the bridge is purely a body transform.
      contextAdditions: {},
      transformBody: body => `${body}\n${cdnScript}\n${configScript}`,
    }
  }
}
