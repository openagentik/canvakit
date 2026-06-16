/**
 * Medium → export defaults + page CSS.
 *
 * A canvas's `medium` (web / document / presentation / image — see
 * `@canvakit/core`) is a design constraint, not just a file format. This maps
 * it to a default artifact `format` (web → html-zip, document/presentation →
 * pdf, image → png) and to the page GEOMETRY, compiled to a `@page` CSS block
 * the headless-Chrome renderer honours via `preferCSSPageSize`.
 *
 * What lives here (works on the base single-pass renderer):
 *   - `@page { size; margin }` geometry, and
 *   - `@page :first { margin: 0 }` for a full-bleed branded cover.
 *
 * What does NOT live here — the document "chrome": running header / footer,
 * page numbers, and a TOC whose entries carry real page numbers. Headless
 * Chrome produces those via the CDP `Page.printToPDF` header/footer templates
 * plus a two-pass page-number extraction (render content → locate headings →
 * render the TOC with the found numbers → merge → re-stamp links). That is the
 * `document` renderer's job (the proven pipeline in the deep-research `bible`
 * skill); `wantsDocumentChrome` flags when a spec needs it so a single-pass
 * caller can route to that renderer instead of silently dropping page numbers.
 */

import type { Medium, PageSpec } from "@canvakit/core"
import type { ExportFormat, PageOptions } from "./types.js"

/** The default artifact shape for a medium. */
export interface MediumDefaults {
  format: ExportFormat
  /** Renderer flags (landscape/scale/background) for png/pdf. */
  page: PageOptions
  /** Default page geometry + chrome (overridden field-by-field by frontmatter `page`). */
  pageSpec?: PageSpec
}

const DEFAULTS: Record<Medium, MediumDefaults> = {
  // Responsive, interactive — the in-app default. No page geometry.
  web: { format: "html-zip", page: {} },
  // Paginated print — A4 portrait with print margins. Document chrome (running
  // header/footer, page numbers, TOC) is added by the document renderer.
  document: {
    format: "pdf",
    page: { background: true },
    pageSpec: {
      size: "A4",
      orientation: "portrait",
      margin: "18mm",
      pageNumbers: true,
    },
  },
  // Landscape 16:9 slides, edge-to-edge.
  presentation: {
    format: "pdf",
    page: { background: true },
    pageSpec: { size: "16:9", margin: "0" },
  },
  // A single fixed-dimension frame — full-page screenshot at 2× for sharpness.
  image: { format: "png", page: { scale: 2 } },
}

/** The default export shape (format + page geometry) for a medium. */
export function mediumDefaults(medium: Medium): MediumDefaults {
  return DEFAULTS[medium]
}

/** Field-by-field merge of a base PageSpec with an override (override wins). */
export function mergePageSpec(
  base: PageSpec | undefined,
  override: PageSpec | undefined
): PageSpec | undefined {
  if (!base) return override
  if (!override) return base
  return { ...base, ...override }
}

const ASPECTS: Record<string, string> = {
  "16:9": "1280px 720px",
  "4:3": "1024px 768px",
  "1:1": "1080px 1080px",
}

const NAMED_PAPER = /^(A3|A4|A5|Letter|Legal|Tabloid)$/i

/**
 * Resolve a {@link PageSpec.size} (+ orientation) to a CSS `@page size` value:
 * named paper (`A4 landscape`), an aspect ratio (`16:9` → `1280px 720px`),
 * `<W>x<H>` pixels, or a raw CSS value passed through. Orientation alone is a
 * valid `@page size` too. Returns null when nothing is specified.
 */
export function resolvePageSize(
  size: string | undefined,
  orientation?: "portrait" | "landscape"
): string | null {
  if (!size) return orientation ?? null
  const s = size.trim()
  if (NAMED_PAPER.test(s)) return orientation ? `${s} ${orientation}` : s
  if (ASPECTS[s]) return ASPECTS[s]
  const px = s.match(/^(\d+)\s*[x×]\s*(\d+)$/i)
  if (px) return `${px[1]}px ${px[2]}px`
  return s // a raw CSS @page size value — trust the author
}

/**
 * Compile a {@link PageSpec} to a `@page` CSS block — geometry (`size`/`margin`)
 * and a full-bleed cover (`@page :first`). Mirrors the bible pipeline's `@page`
 * CSS; honoured by Chrome via `preferCSSPageSize`. Returns null when the spec
 * implies no page rules. (Running header/footer/page numbers are NOT CSS here —
 * they come from the document renderer; see {@link wantsDocumentChrome}.)
 */
export function pageCssFor(spec: PageSpec | undefined): string | null {
  if (!spec) return null
  const rules: string[] = []
  const decls: string[] = []
  const size = resolvePageSize(spec.size, spec.orientation)
  if (size) decls.push(`  size: ${size};`)
  if (spec.margin != null) decls.push(`  margin: ${spec.margin};`)
  if (decls.length) rules.push(`@page {\n${decls.join("\n")}\n}`)
  // Full-bleed cover: the first page drops its margin so a branded cover
  // <section> fills it (and the CDP renderer skips its header/footer there).
  if (spec.cover) rules.push(`@page :first { margin: 0; }`)
  return rules.length ? rules.join("\n") : null
}

/**
 * True when a spec asks for document chrome — a running header / footer / page
 * numbers — which Chrome only produces through the CDP `printToPDF` header/
 * footer templates (the `document` renderer), never from `@page` CSS on the
 * base single-pass renderer. Callers use this to route to that renderer (or to
 * warn) rather than emit page-number CSS Chrome's CLI silently ignores.
 */
export function wantsDocumentChrome(spec: PageSpec | undefined): boolean {
  return Boolean(spec && (spec.header || spec.footer || spec.pageNumbers))
}

/**
 * Inject a `@page` CSS block into an HTML document's `<head>`. Placed right
 * after `<head>` so author styles (later in the head) still win the cascade.
 * No-op when `css` is null. Prepends a `<style>` when there's no `<head>`.
 */
export function applyPageCss(html: string, css: string | null): string {
  if (!css) return html
  const style = `<style data-canvakit="page">\n${css}\n</style>`
  const headOpen = html.match(/<head[^>]*>/i)
  if (headOpen?.index != null) {
    const at = headOpen.index + headOpen[0].length
    return html.slice(0, at) + style + html.slice(at)
  }
  return style + html
}
