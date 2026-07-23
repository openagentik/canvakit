/**
 * Design-kit preview template — a self-contained HTML document that
 * visualises a parsed DESIGN.md: colour swatches, typography ladder,
 * spacing + radius bars, and a small components showcase.
 *
 * Rendering contract:
 *   - The consumer calls `renderPreviewHtml(tokens, options)` with a
 *     `DesignFrontmatter` (typically the `tokens` field returned by
 *     `parseDesign`).
 *   - The function builds pure HTML with inline styles that reference
 *     CSS custom properties (`var(--color-primary)`) emitted by
 *     `toCssVars`. A `<style>:root{…}</style>` block is prepended so
 *     the document is self-contained — it renders correctly as a
 *     stand-alone file in an iframe or when served directly.
 *   - No Mustache / template engine. We assemble the HTML
 *     programmatically because every section's structure depends on
 *     which tokens are present (a design with only `colors` shouldn't
 *     render an empty typography heading).
 *
 * Kept inside @designkit-sh/core so the preview stays colocated with
 * the schema — any future schema addition (e.g. `motion`) can extend
 * the preview in the same PR.
 */

import type { DesignFrontmatter, FontRule } from "./schema.js"
import { toCssVars, sanitizeCssValue } from "./css.js"

/**
 * Escape a string for HTML context (`<` / `>` / `&` / `"`). Shared
 * by every renderer helper below so user-supplied labels and token
 * names land in text nodes / attribute values without breaking out.
 */
function escape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/**
 * Escape a CSS declaration value for an inline `style="..."` attribute:
 * first pass through `sanitizeCssValue` (strips CSS-rule-breakouts —
 * `{`, `}`, extra `;`s) then through HTML escape (handles `&` / `"`).
 * Kit authors control these values, but an untrusted author must not
 * be able to inject sibling CSS rules that fetch tracking pixels or
 * overlay phishing content. Keep this the *only* path from parsed
 * token to inline-style output.
 */
function cssAttr(value: string): string {
  return escape(sanitizeCssValue(value))
}

export interface PreviewOptions {
  /** Document title. Falls back to `tokens.name` or "Design Kit". */
  title?: string
  /** Short description under the title. Falls back to `tokens.description`. */
  subtitle?: string
}

/**
 * Font families we explicitly treat as system / non-Google — skipping
 * them avoids 404s against `fonts.googleapis.com/css2?family=…` which
 * would fall back to a generic typeface and render less faithfully
 * than the parent UI's own `font-family` stack.
 */
const NON_GOOGLE_FAMILIES = new Set<string>([
  // Generic CSS keywords
  "serif",
  "sans-serif",
  "monospace",
  "system-ui",
  "ui-monospace",
  "ui-serif",
  "ui-sans-serif",
  "ui-rounded",
  "cursive",
  "fantasy",
  // Common OS / commercial faces
  "Arial",
  "Helvetica",
  "Helvetica Neue",
  "Times",
  "Times New Roman",
  "Courier",
  "Courier New",
  "Georgia",
  "Verdana",
  "Tahoma",
  "Trebuchet MS",
  "Segoe UI",
  "Segoe UI Emoji",
  "Segoe UI Symbol",
  "Apple Color Emoji",
  "-apple-system",
  "BlinkMacSystemFont",
  "SF Pro",
  "SF Pro Text",
  "SF Pro Display",
  "SF Mono",
  "SFMono-Regular",
  "Menlo",
  "Monaco",
  "Consolas",
  "Liberation Mono",
  "DejaVu Sans Mono",
  "Lucida Console",
  "Söhne",
  "Soehne",
  "OpenAI Sans",
  "Graphik",
  "Noto Sans",
  "Noto Color Emoji",
])

/**
 * Walk the typography + component font declarations and return the
 * distinct Google-candidate families — i.e. anything that isn't a
 * system/generic keyword, a `var(...)` reference, or a known
 * commercial family. Deduplicated, stable order (first appearance).
 */
function collectGoogleFontFamilies(tokens: DesignFrontmatter): string[] {
  const out = new Set<string>()
  const consider = (family: string | undefined): void => {
    if (!family) return
    for (const raw of family.split(",")) {
      const name = raw.trim().replace(/^['"]|['"]$/g, "")
      if (!name) continue
      if (NON_GOOGLE_FAMILIES.has(name)) continue
      if (name.toLowerCase().startsWith("var(")) continue
      // Single-word generics we may not have enumerated above.
      if (/^(inherit|initial|unset|revert)$/i.test(name)) continue
      out.add(name)
    }
  }
  for (const rule of Object.values(tokens.typography ?? {})) {
    if (rule && typeof rule === "object") {
      consider((rule as { family?: string }).family)
    }
  }
  return Array.from(out)
}

/**
 * Emit a `<link>` to Google Fonts CSS2 loading every family found in
 * the design's typography tokens. Uses common weight ranges (400/500/
 * 600/700) so headings render at their declared weight. When no
 * Google-candidate families exist, returns an empty string so the
 * document stays offline-safe.
 */
function renderFontLink(tokens: DesignFrontmatter): string {
  const families = collectGoogleFontFamilies(tokens)
  if (families.length === 0) return ""
  const params = families
    .map(
      name =>
        `family=${encodeURIComponent(name).replace(/%20/g, "+")}:wght@400;500;600;700`
    )
    .join("&")
  const href = `https://fonts.googleapis.com/css2?${params}&display=swap`
  return `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${escape(href)}">`
}

/**
 * Render a full `<!DOCTYPE html>` preview for a parsed design.
 */
export function renderPreviewHtml(
  tokens: DesignFrontmatter,
  options: PreviewOptions = {}
): string {
  const title = escape(
    options.title ??
      (typeof tokens.name === "string" ? tokens.name : "Design Kit")
  )
  const subtitle = escape(
    options.subtitle ??
      (typeof tokens.description === "string" ? tokens.description : "")
  )

  const colorsSection = renderColors(tokens.colors ?? {})
  const typographySection = renderTypography(tokens.typography ?? {})
  const spacingSection = renderScalarBars(
    "Spacing",
    tokens.spacing ?? {},
    "var(--color-ink, #111)"
  )
  const radiusSection = renderRadius(tokens.rounded ?? {})
  const shadowsSection = renderShadows(tokens.shadows ?? {})
  const componentsSection = renderComponents(tokens.components ?? {})

  const cssVars = toCssVars(tokens)
  const fontLink = renderFontLink(tokens)

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title} — Design Kit Preview</title>
${fontLink}
<style data-design-kit="root">
${cssVars}
</style>
<style data-design-kit="preview">
  :root {
    --dk-bg: var(--color-background, #fafafa);
    --dk-surface: var(--color-surface, #ffffff);
    --dk-ink: var(--color-ink, #111111);
    --dk-ink-muted: var(--color-ink-muted, #6b7280);
    --dk-border: var(--color-border, rgba(0,0,0,0.08));
    --dk-accent: var(--color-accent, #6366f1);
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--dk-bg); color: var(--dk-ink); font-family: var(--font-body-family, system-ui, sans-serif); font-size: 15px; line-height: 1.5; }
  .dk-root { max-width: 1100px; margin: 0 auto; padding: 48px 32px 80px; }
  .dk-header { border-bottom: 1px solid var(--dk-border); padding-bottom: 20px; margin-bottom: 40px; }
  .dk-title { font-size: 2rem; font-weight: 700; letter-spacing: -0.01em; margin: 0; font-family: var(--font-h1-family, inherit); }
  .dk-subtitle { font-size: 0.9375rem; color: var(--dk-ink-muted); margin: 8px 0 0; max-width: 60ch; }
  .dk-section { margin-bottom: 48px; }
  .dk-section-label { font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: var(--dk-ink-muted); margin: 0 0 16px; }
  .dk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px; }
  .dk-swatch { background: var(--dk-surface); border: 1px solid var(--dk-border); border-radius: var(--rounded-md, 8px); overflow: hidden; }
  .dk-swatch-chip { height: 76px; }
  .dk-swatch-meta { padding: 10px 12px; }
  .dk-swatch-name { font-size: 0.75rem; font-weight: 600; color: var(--dk-ink); margin: 0; }
  .dk-swatch-value { font-size: 0.6875rem; color: var(--dk-ink-muted); font-family: ui-monospace, "SF Mono", monospace; margin: 2px 0 0; }
  .dk-type-row { display: flex; align-items: baseline; gap: 16px; padding: 14px 0; border-top: 1px solid var(--dk-border); }
  .dk-type-row:first-child { border-top: 0; }
  .dk-type-label { flex-shrink: 0; width: 80px; font-size: 0.6875rem; color: var(--dk-ink-muted); font-family: ui-monospace, "SF Mono", monospace; }
  .dk-type-sample { flex: 1; min-width: 0; }
  .dk-type-specs { flex-shrink: 0; font-size: 0.6875rem; color: var(--dk-ink-muted); font-family: ui-monospace, "SF Mono", monospace; text-align: right; }
  .dk-bar-row { display: flex; align-items: center; gap: 14px; padding: 10px 0; }
  .dk-bar-key { width: 64px; font-size: 0.75rem; font-family: ui-monospace, "SF Mono", monospace; color: var(--dk-ink-muted); }
  .dk-bar-visual { flex: 1; height: 12px; background: var(--dk-ink); opacity: 0.85; border-radius: 2px; }
  .dk-bar-value { width: 72px; font-size: 0.75rem; color: var(--dk-ink-muted); font-family: ui-monospace, "SF Mono", monospace; text-align: right; }
  .dk-radius-row { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 12px; }
  .dk-radius-card { background: var(--dk-surface); border: 1px solid var(--dk-border); aspect-ratio: 1.6 / 1; display: flex; align-items: flex-end; justify-content: flex-start; padding: 10px; }
  .dk-radius-card-meta { font-size: 0.6875rem; color: var(--dk-ink-muted); font-family: ui-monospace, "SF Mono", monospace; }
  .dk-shadow-row { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 20px; padding: 12px; }
  .dk-shadow-card { aspect-ratio: 1 / 1; background: var(--dk-surface); border-radius: var(--rounded-md, 8px); display: flex; align-items: flex-end; padding: 10px; }
  .dk-shadow-card-meta { font-size: 0.6875rem; color: var(--dk-ink-muted); font-family: ui-monospace, "SF Mono", monospace; }
  .dk-components { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
  .dk-component-card { background: var(--dk-surface); border: 1px solid var(--dk-border); border-radius: var(--rounded-md, 8px); padding: 20px; }
  .dk-component-label { font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--dk-ink-muted); margin: 0 0 12px; }
  .dk-empty { font-size: 0.8125rem; color: var(--dk-ink-muted); font-style: italic; }
</style>
</head>
<body>
<div class="dk-root">
  <header class="dk-header">
    <h1 class="dk-title">${title}</h1>
    ${subtitle ? `<p class="dk-subtitle">${subtitle}</p>` : ""}
  </header>
  ${colorsSection}
  ${typographySection}
  ${spacingSection}
  ${radiusSection}
  ${shadowsSection}
  ${componentsSection}
</div>
</body>
</html>`
}

function renderColors(colors: Record<string, string>): string {
  const entries = Object.entries(colors)
  if (entries.length === 0) return ""
  const swatches = entries
    .map(([name, value]) => {
      // `inline` goes into `style="background:..."` — must survive CSS
      // declaration sanitisation. `label` goes into a text node — HTML
      // escape is enough.
      const inline = cssAttr(value)
      const label = escape(value)
      return `<div class="dk-swatch">
    <div class="dk-swatch-chip" style="background:${inline};"></div>
    <div class="dk-swatch-meta">
      <p class="dk-swatch-name">${escape(name)}</p>
      <p class="dk-swatch-value">${label}</p>
    </div>
  </div>`
    })
    .join("\n")
  return `<section class="dk-section">
  <h2 class="dk-section-label">Colors</h2>
  <div class="dk-grid">${swatches}</div>
</section>`
}

function renderTypography(typography: Record<string, FontRule>): string {
  const entries = Object.entries(typography)
  if (entries.length === 0) return ""
  const rows = entries
    .map(([slot, rule]) => {
      const family = rule.family ? `font-family:${cssAttr(rule.family)};` : ""
      const size = rule.size ? `font-size:${cssAttr(rule.size)};` : ""
      const weight =
        rule.weight !== undefined
          ? `font-weight:${cssAttr(String(rule.weight))};`
          : ""
      const lineHeight =
        rule.lineHeight !== undefined
          ? `line-height:${cssAttr(String(rule.lineHeight))};`
          : ""
      const spacing = rule.letterSpacing
        ? `letter-spacing:${cssAttr(rule.letterSpacing)};`
        : ""
      const transform = rule.textTransform
        ? `text-transform:${cssAttr(rule.textTransform)};`
        : ""
      const style = `${family}${size}${weight}${lineHeight}${spacing}${transform}`
      const specs = [
        rule.family,
        rule.size,
        rule.weight !== undefined ? `${rule.weight}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
      const sample = sampleForSlot(slot)
      return `<div class="dk-type-row">
    <span class="dk-type-label">${escape(slot)}</span>
    <div class="dk-type-sample" style="${style}">${escape(sample)}</div>
    <span class="dk-type-specs">${escape(specs)}</span>
  </div>`
    })
    .join("\n")
  return `<section class="dk-section">
  <h2 class="dk-section-label">Typography</h2>
  <div>${rows}</div>
</section>`
}

function sampleForSlot(slot: string): string {
  const lower = slot.toLowerCase()
  if (lower.startsWith("h1") || lower === "hero" || lower === "display")
    return "The quick brown fox"
  if (lower.startsWith("h2")) return "Section heading"
  if (lower.startsWith("h3") || lower === "title") return "Subsection title"
  if (lower === "body" || lower === "paragraph" || lower === "p")
    return "Body text sits at the backbone of any interface. It should read comfortably across sizes."
  if (lower === "caption" || lower === "label" || lower === "overline")
    return "SUPPORTING LABEL"
  if (lower === "mono" || lower === "code") return "const answer = 42;"
  return "The quick brown fox jumps over the lazy dog"
}

function renderScalarBars(
  heading: string,
  map: Record<string, string>,
  color: string
): string {
  const entries = Object.entries(map)
  if (entries.length === 0) return ""
  const maxPx = entries
    .map(([, v]) => parsePxLike(v))
    .reduce((m, n) => Math.max(m, n), 1)
  const rows = entries
    .map(([key, value]) => {
      const px = parsePxLike(value)
      const width = Math.max(4, Math.min(100, (px / maxPx) * 100))
      return `<div class="dk-bar-row">
    <span class="dk-bar-key">${escape(key)}</span>
    <div class="dk-bar-visual" style="width:${width}%; background:${cssAttr(color)};"></div>
    <span class="dk-bar-value">${escape(value)}</span>
  </div>`
    })
    .join("\n")
  return `<section class="dk-section">
  <h2 class="dk-section-label">${escape(heading)}</h2>
  <div>${rows}</div>
</section>`
}

function renderRadius(rounded: Record<string, string>): string {
  const entries = Object.entries(rounded)
  if (entries.length === 0) return ""
  const cards = entries
    .map(
      ([key, value]) =>
        `<div class="dk-radius-card" style="border-radius:${cssAttr(value)};">
    <span class="dk-radius-card-meta">${escape(key)} · ${escape(value)}</span>
  </div>`
    )
    .join("\n")
  return `<section class="dk-section">
  <h2 class="dk-section-label">Radius</h2>
  <div class="dk-radius-row">${cards}</div>
</section>`
}

function renderShadows(shadows: Record<string, string>): string {
  const entries = Object.entries(shadows)
  if (entries.length === 0) return ""
  const cards = entries
    .map(
      ([key, value]) =>
        `<div class="dk-shadow-card" style="box-shadow:${cssAttr(value)};">
    <span class="dk-shadow-card-meta">${escape(key)}</span>
  </div>`
    )
    .join("\n")
  return `<section class="dk-section">
  <h2 class="dk-section-label">Shadows</h2>
  <div class="dk-shadow-row">${cards}</div>
</section>`
}

function renderComponents(
  components: Record<string, Record<string, string>>
): string {
  const entries = Object.entries(components)
  if (entries.length === 0) return ""
  const cards = entries
    .map(([name, tokens]) => {
      const preview = renderComponentPreview(name, tokens)
      return `<div class="dk-component-card">
    <p class="dk-component-label">${escape(name)}</p>
    ${preview}
  </div>`
    })
    .join("\n")
  return `<section class="dk-section">
  <h2 class="dk-section-label">Components</h2>
  <div class="dk-components">${cards}</div>
</section>`
}

function renderComponentPreview(
  name: string,
  tokens: Record<string, string>
): string {
  const lower = name.toLowerCase()
  const style = componentInlineStyle(tokens)
  const label = prettyComponentLabel(name)
  if (lower.includes("button")) {
    return `<button type="button" style="${style};border-width:1px;border-style:solid;cursor:pointer;font:inherit;">${escape(label)}</button>`
  }
  if (lower.includes("card")) {
    return `<div style="${style};border-width:1px;border-style:solid;min-height:72px;">
      <p style="margin:0 0 6px;font-weight:600;">${escape(label)}</p>
      <p style="margin:0;font-size:0.8125rem;opacity:0.7;">A content card rendered with this component's tokens.</p>
    </div>`
  }
  if (lower.includes("input") || lower.includes("field")) {
    return `<input type="text" placeholder="${escape(label)}" style="${style};border-width:1px;border-style:solid;width:100%;font:inherit;" />`
  }
  if (
    lower.includes("badge") ||
    lower.includes("tag") ||
    lower.includes("chip")
  ) {
    return `<span style="${style};border-width:1px;border-style:solid;display:inline-block;font-size:0.75rem;">${escape(label)}</span>`
  }
  return `<div style="${style};border-width:1px;border-style:solid;">
    <p style="margin:0;font-size:0.8125rem;">${escape(label)}</p>
  </div>`
}

const COMPONENT_STYLE_KEYS: Record<string, string> = {
  background: "background",
  color: "color",
  border: "border",
  borderColor: "border-color",
  radius: "border-radius",
  borderRadius: "border-radius",
  padding: "padding",
  margin: "margin",
  fontSize: "font-size",
  fontWeight: "font-weight",
  lineHeight: "line-height",
  boxShadow: "box-shadow",
  shadow: "box-shadow",
}

function componentInlineStyle(tokens: Record<string, string>): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(tokens)) {
    const cssProp = COMPONENT_STYLE_KEYS[key] ?? kebab(key)
    if (!value) continue
    parts.push(`${cssProp}:${cssAttr(value)}`)
  }
  return parts.join(";")
}

function prettyComponentLabel(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ")
}

function kebab(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()
}

function parsePxLike(value: string): number {
  const match = /(-?\d*\.?\d+)/.exec(value)
  if (!match || match[1] === undefined) return 0
  const n = parseFloat(match[1])
  if (Number.isNaN(n)) return 0
  if (value.includes("rem")) return n * 16
  if (value.includes("em")) return n * 16
  return n
}
