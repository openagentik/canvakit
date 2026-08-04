/**
 * toDocx — project a rendered canvas (HTML) to an editable Word document
 * (.docx). The "lawyers live in Word" artifact: where pdf is the fixed
 * deliverable, docx is the editable one — headings, paragraphs, emphasis,
 * lists, tables and links survive as real Word structure the recipient can
 * keep working on.
 *
 * Conversion is `@turbodocx/html-to-docx` (the maintained fork of
 * html-to-docx — pure JS, no browser). Word takes semantic structure +
 * inline styles, not stylesheets, so we feed it the document BODY only and
 * strip the visual chrome (style / script / svg) — the same projection
 * stance as `htmlToText`. Loaded lazily so importing the package stays
 * cheap (the lib pulls an HTML parser + minifier at module load).
 *
 * A `document`-medium export prepends the resolved cover page (see
 * `resolveCover`) on its own page; the TOC is NOT pre-baked — Word owns
 * pagination, so a Word-native TOC (References → Table of Contents) is the
 * correct tool there, unlike the pdf pipeline's two-pass page-number bake.
 */

import type { PageSpec } from "@canvakit/core"

/** `PageSpec.header` / `.footer` — string | {left,center,right} slots. */
type HeaderFooterSpec = NonNullable<PageSpec["header"]>

/** The `@turbodocx/html-to-docx` entry — typed structurally so the dep can
 *  stay a lazy import (its d.ts is `export =`). */
type HtmlToDocxFn = (
  htmlString: string,
  headerHtml?: string | null,
  documentOptions?: {
    orientation?: "portrait" | "landscape"
    title?: string
    creator?: string
    header?: boolean
    footer?: boolean
    pageNumber?: boolean
    table?: { row?: { cantSplit?: boolean } }
  },
  footerHtml?: string | null
) => Promise<ArrayBuffer | Blob | Buffer>

async function loadHtmlToDocx(): Promise<HtmlToDocxFn> {
  try {
    const mod = (await import("@turbodocx/html-to-docx")) as unknown as {
      default?: HtmlToDocxFn
    } & HtmlToDocxFn
    return (mod.default ?? mod) as HtmlToDocxFn
  } catch {
    throw new Error(
      "toDocx needs `@turbodocx/html-to-docx`. Install it: pnpm add @turbodocx/html-to-docx"
    )
  }
}

/** Options for {@link toDocx}. */
export interface DocxOptions {
  /** Document metadata title (Word file properties). */
  title?: string
  /**
   * Cover HTML — prepended as the first page (page break after). A full HTML
   * document or a fragment; only its body content is used. Pair with
   * `resolveCover` for the branded auto-cover.
   */
  cover?: string
  /** Running header text (every page). */
  header?: string
  /** Running footer text (page numbers append when {@link DocxOptions.pageNumbers}). */
  footer?: string
  /** Page number at the bottom of every page. */
  pageNumbers?: boolean
  /** Page orientation (default portrait). */
  orientation?: "portrait" | "landscape"
}

/** Body content of an HTML string (the input verbatim when there's no <body>). */
function bodyInner(html: string): string {
  const m = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)
  return m?.[1] ?? html
}

/**
 * Reduce HTML to what Word can hold: body content minus the visual chrome
 * (comments, style / script / svg / noscript / template — Word takes structure
 * + inline styles, not stylesheets or vector chrome).
 */
function docxContent(html: string): string {
  return bodyInner(html)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|svg|noscript|template)\b[\s\S]*?<\/\1>/gi, "")
}

/**
 * Compose the docx source document: optional cover page (page break after) +
 * content, as one clean body-only HTML document. Exported for testing.
 */
export function composeDocxHtml(contentHtml: string, coverHtml?: string): string {
  const parts = [
    ...(coverHtml
      ? [docxContent(coverHtml), `<div style="page-break-after: always"></div>`]
      : []),
    docxContent(contentHtml),
  ]
  return (
    `<!DOCTYPE html><html><head><meta charset="utf-8"></head>` +
    `<body>${parts.join("")}</body></html>`
  )
}

/**
 * Flatten a {@link HeaderFooterSpec} (string | {left,center,right}) to the
 * single running-text line a docx header/footer holds. Exported for testing.
 */
export function headerFooterText(
  spec: HeaderFooterSpec | undefined
): string | undefined {
  if (!spec) return undefined
  if (typeof spec === "string") return spec.trim() || undefined
  const parts = [spec.left, spec.center, spec.right]
    .map(s => s?.trim())
    .filter((s): s is string => Boolean(s))
  return parts.length ? parts.join(" — ") : undefined
}

const escapeHtml = (s: string): string =>
  s.replace(
    /[&<>"]/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c
  )

/** Convert rendered canvas HTML to a .docx file (bytes). */
export async function toDocx(
  html: string,
  opts: DocxOptions = {}
): Promise<Buffer> {
  const htmlToDocx = await loadHtmlToDocx()
  const source = composeDocxHtml(html, opts.cover)
  const headerHtml = opts.header
    ? `<p style="font-size:9pt;color:#5b6170">${escapeHtml(opts.header)}</p>`
    : null
  const footerHtml = opts.footer
    ? `<p style="font-size:9pt;color:#5b6170">${escapeHtml(opts.footer)}</p>`
    : null
  const wantsFooter = Boolean(opts.footer) || Boolean(opts.pageNumbers)
  const out = await htmlToDocx(
    source,
    headerHtml,
    {
      orientation: opts.orientation ?? "portrait",
      title: opts.title,
      header: Boolean(opts.header),
      footer: wantsFooter,
      // pageNumber renders in the footer, so it needs `footer: true` (set above).
      pageNumber: Boolean(opts.pageNumbers),
      // Keep table rows on one page — the sane default for report tables.
      table: { row: { cantSplit: true } },
    },
    footerHtml
  )
  if (Buffer.isBuffer(out)) return out
  if (out instanceof ArrayBuffer) return Buffer.from(out)
  return Buffer.from(await out.arrayBuffer())
}
