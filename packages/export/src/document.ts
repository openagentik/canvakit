/**
 * renderDocumentPdf — assemble a bible-grade PDF document from canvas HTML:
 * a branded cover, a clickable Table of Contents whose entries carry REAL page
 * numbers, and numbered content with a running header/footer.
 *
 * This is the multi-pass engine the `document` medium needs and that no single
 * print pass can do (Chrome has no `target-counter` for TOC page numbers).
 * Ported from the proven deep-research `bible` pipeline (make-bible.sh) — the
 * skill is left intact; this is the package-level, HTML-input generalisation:
 *
 *   1. extract h1/h2 headings from the content → TOC entries (+ inject ids)
 *   2. render content via CDP (page numbers from 1, running header/footer)
 *   3. locate each heading's page by text search (pdfjs) → page map
 *   4. render the TOC (with the found page numbers) + the cover (unnumbered)
 *   5. merge cover + TOC + content (pdf-lib)
 *   6. re-stamp clickable TOC link annotations (pdf-lib) — the split render
 *      drops them, so we add GoTo links from each TOC row to its content page
 *
 * Engine deps are lazy + optional: pdfjs-dist (text/layout) + pdf-lib (merge +
 * annotations). The core export (`exportHtml`/`exportCanvas`) never loads them.
 */

import { cdpChromeRenderer, type HeaderFooter, type Slot } from "./cdp.js"
import { applyPageCss, pageCssFor } from "./medium.js"
import type { PageSpec } from "@canvakit/core"

export interface DocumentTocEntry {
  level: number
  label: string
  slug: string
}

export interface DocumentOptions {
  /** Content HTML (a full document, head + body). Its h1/h2 headings become the TOC. */
  contentHtml: string
  /**
   * Optional cover HTML — the FRONT full-bleed pages (1re / 2e de couverture).
   * One string → a single full-bleed first page; an array → several front pages
   * (front cover, inside cover, a statement / key-facts page, …) rendered in
   * order before the TOC. All are margin-0 with no running header/footer; each
   * entry may itself span multiple pages.
   */
  coverHtml?: string | string[]
  /**
   * Optional BACK full-bleed pages (3e / 4e de couverture) — appended after the
   * content, the last entry becoming the final page (the quatrième de
   * couverture / back cover). Same string|array shape and full-bleed treatment
   * as {@link coverHtml}; they sit after the content so they don't shift the TOC
   * page numbers or content links.
   */
  backHtml?: string | string[]
  /** Heading levels to list in the TOC. Default [1, 2]. */
  tocLevels?: number[]
  /** TOC page heading. Default "Contents". */
  tocTitle?: string
  /** Heading labels to OMIT from the TOC (matched case/space/punct-insensitively), e.g. ["Executive summary", "Sources"]. */
  tocExclude?: string[]
  /** Running-header content (top margin). String or `{left,center,right}` slots. */
  header?: HeaderFooter
  /** Running-footer content (bottom margin). String or `{left,center,right}` slots; page numbers default to the right slot. */
  footer?: HeaderFooter
  /** Slot the auto page numbers occupy. Default `right`. */
  pageNumbersSlot?: Slot
  /** Page geometry. Default A4 portrait, 18mm margin. */
  pageSpec?: PageSpec
  /** Extra CSS for the generated TOC page (brand match — overrides the defaults). */
  tocCss?: string
  /** Raw HTML injected into the TOC page `<head>` — e.g. a web-font `<link>` so the TOC can match brand type (the TOC is a normal page, NOT a Chrome header template, so web fonts work). */
  tocHead?: string
  /** Chrome binary (else discovered). */
  chrome?: string
  /**
   * Print-time shrink-to-fit for the CONTENT pass (0.1-2, forwarded to CDP
   * `Page.printToPDF`'s `scale`) — covers/TOC render at their normal size
   * regardless, since the overflow this corrects is content length, not
   * cover/TOC length.
   */
  scale?: number
}

export interface DocumentResult {
  bytes: Buffer
  pages: number
  toc: DocumentTocEntry[]
  /** slug → content-local page (1-based). */
  pageMap: Record<string, number>
  /** Entries whose page / TOC row couldn't be resolved. */
  warnings: string[]
}

// ── lazy engine deps ────────────────────────────────────────────────

/** pdfjs text item — only the fields we read. */
interface PdfTextItem {
  str?: string
  width?: number
  transform?: number[]
}
interface PdfPage {
  getTextContent(): Promise<{ items: PdfTextItem[] }>
}
interface PdfDoc {
  numPages: number
  getPage(n: number): Promise<PdfPage>
}
interface Pdfjs {
  getDocument(args: { data: Uint8Array; useSystemFonts?: boolean }): {
    promise: Promise<PdfDoc>
  }
}

async function loadPdfjs(): Promise<Pdfjs> {
  try {
    return (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as Pdfjs
  } catch {
    throw new Error(
      "renderDocumentPdf needs `pdfjs-dist` (TOC page extraction). Install it: pnpm add pdfjs-dist"
    )
  }
}

/** The slice of pdf-lib we use. */
interface PdfLib {
  PDFDocument: {
    create(): Promise<PdfLibDoc>
    load(data: Uint8Array): Promise<PdfLibDoc>
  }
  PDFName: { of(name: string): unknown }
  PDFArray: new (...args: never[]) => unknown
}
interface PdfLibPage {
  ref: unknown
  node: { get(key: unknown): unknown; set(key: unknown, value: unknown): void }
  getWidth(): number
}
interface PdfLibDoc {
  getPages(): PdfLibPage[]
  getPageIndices(): number[]
  copyPages(src: PdfLibDoc, indices: number[]): Promise<PdfLibPage[]>
  addPage(page: PdfLibPage): void
  context: {
    obj(value: unknown): unknown
    register(obj: unknown): unknown
  }
  save(): Promise<Uint8Array>
}

async function loadPdfLib(): Promise<PdfLib> {
  try {
    return (await import("pdf-lib")) as unknown as PdfLib
  } catch {
    throw new Error(
      "renderDocumentPdf needs `pdf-lib` (merge + clickable TOC links). Install it: pnpm add pdf-lib"
    )
  }
}

// ── small helpers ───────────────────────────────────────────────────

const stripTags = (h: string): string => h.replace(/<[^>]+>/g, "")

/**
 * Decode the HTML entities a markdown renderer escapes into headings (`&#39;`,
 * `&amp;`, …) so they collapse to the glyph the rendered PDF actually shows.
 * Without this, `norm("What &#39;Responsible&#39;")` leaks the digits `39` into
 * the match key and the heading's page can never be located by text search.
 */
const decodeEntities = (s: string): string =>
  s
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) =>
      String.fromCharCode(parseInt(h, 16))
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")

/**
 * Match key for locating a heading in rendered-PDF text: entity-decode (so an
 * escaped `&#39;` collapses to the glyph the PDF shows, not the digits `39`),
 * lowercase, drop everything but [a-z0-9]. Used to match a TOC label against the
 * text pdfjs extracts from each page. Exported for regression testing.
 */
export const matchKey = (s: string): string =>
  decodeEntities(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
const norm = matchKey

function makeSlugger(): (text: string) => string {
  const seen = new Map<string, number>()
  return (text: string): string => {
    const base =
      decodeEntities(stripTags(text))
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || "h"
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n === 1 ? base : `${base}-${n}`
  }
}

// ── stages ──────────────────────────────────────────────────────────

/** Extract h1/h2 headings → TOC entries, injecting `id`s so anchors resolve. */
function extractToc(
  html: string,
  levels: number[],
  exclude: string[] = []
): { html: string; toc: DocumentTocEntry[] } {
  const slugger = makeSlugger()
  const excluded = new Set(exclude.map(matchKey))
  const toc: DocumentTocEntry[] = []
  const out = html.replace(
    /<h([1-6])([^>]*)>([\s\S]*?)<\/h\1>/gi,
    (m, lvl: string, attrs: string, inner: string) => {
      const level = Number(lvl)
      const label = stripTags(inner).replace(/\s+/g, " ").trim()
      if (!levels.includes(level) || !label) return m
      // A heading can still carry its id for in-doc anchors; it's just kept off the TOC.
      if (excluded.has(matchKey(label))) return m
      const idMatch = attrs.match(/\bid=["']([^"']+)["']/)
      const slug = idMatch?.[1] ?? slugger(label)
      toc.push({ level, label, slug })
      const attrs2 = idMatch ? attrs : `${attrs} id="${slug}"`
      return `<h${lvl}${attrs2}>${inner}</h${lvl}>`
    }
  )
  return { html: out, toc }
}

/** Locate each TOC entry's page in the content PDF by text search. */
async function extractPageMap(
  pdfBytes: Buffer,
  toc: DocumentTocEntry[]
): Promise<Record<string, number>> {
  const pdfjs = await loadPdfjs()
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(Buffer.from(pdfBytes)),
    useSystemFonts: true,
  }).promise
  const pagesText: string[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const tc = await page.getTextContent()
    pagesText.push(norm(tc.items.map(i => i.str ?? "").join("")))
  }
  const map: Record<string, number> = {}
  for (const e of toc) {
    const needle = norm(e.label)
    const idx = pagesText.findIndex(t => t.includes(needle))
    if (idx >= 0) map[e.slug] = idx + 1
  }
  return map
}

const DEFAULT_TOC_CSS = `
  .ck-toc{ padding-top:4mm; font-family:system-ui,-apple-system,'Segoe UI',sans-serif; color:#16181d; }
  .ck-toc-h{ font-size:20pt; font-weight:700; margin:0 0 8mm; }
  .ck-toc-row{ display:flex; align-items:baseline; gap:3mm; padding:1.2mm 0; font-size:10.5pt; text-decoration:none; color:#16181d; }
  .ck-toc-row.lvl1{ font-weight:700; margin-top:5mm; color:#4f46e5; }
  .ck-toc-label{ flex:none; } .ck-toc-dots{ flex:1; border-bottom:1px dotted #c7cbe0; transform:translateY(-1px); }
  .ck-toc-page{ flex:none; color:#5b6170; font-variant-numeric:tabular-nums; }
`

/** Build the TOC HTML with the resolved page numbers. */
function buildTocHtml(
  toc: DocumentTocEntry[],
  pageMap: Record<string, number>,
  title: string,
  extraCss: string | undefined,
  pageCss: string | null,
  head: string | undefined
): string {
  const rows = toc
    .map(e => {
      const page = pageMap[e.slug] ?? ""
      return (
        `<a class="ck-toc-row lvl${e.level}" href="#${e.slug}">` +
        `<span class="ck-toc-label">${e.label}</span>` +
        `<span class="ck-toc-dots"></span>` +
        `<span class="ck-toc-page">${page}</span></a>`
      )
    })
    .join("")
  return (
    `<!doctype html><html><head><meta charset="utf-8">${head ?? ""}` +
    `<style>${pageCss ?? ""}${DEFAULT_TOC_CSS}${extraCss ?? ""}</style></head>` +
    `<body><nav class="ck-toc"><div class="ck-toc-h">${title}</div>${rows}</nav></body></html>`
  )
}

/** Merge a list of PDFs (pdf-lib copyPages); returns bytes + per-part page counts. */
async function mergePdfs(
  parts: Buffer[]
): Promise<{ bytes: Buffer; counts: number[] }> {
  const { PDFDocument } = await loadPdfLib()
  const out = await PDFDocument.create()
  const counts: number[] = []
  for (const part of parts) {
    const src = await PDFDocument.load(new Uint8Array(Buffer.from(part)))
    const idxs = src.getPageIndices()
    counts.push(idxs.length)
    const copied = await out.copyPages(src, idxs)
    for (const p of copied) out.addPage(p)
  }
  return { bytes: Buffer.from(await out.save()), counts }
}

/** Re-add clickable GoTo links from each TOC row to its content page. */
async function stampTocLinks(
  mergedBytes: Buffer,
  toc: DocumentTocEntry[],
  pageMap: Record<string, number>,
  coverPages: number,
  tocPages: number
): Promise<{ bytes: Buffer; stamped: number; warnings: string[] }> {
  const pdfjs = await loadPdfjs()
  const { PDFDocument, PDFName, PDFArray } = await loadPdfLib()

  // 1-indexed page numbers of the TOC section.
  const tocPageNos = Array.from(
    { length: tocPages },
    (_, i) => coverPages + 1 + i
  )

  // Read TOC row baselines from the merged PDF (pdfjs detaches its buffer).
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(Buffer.from(mergedBytes)),
    useSystemFonts: true,
  }).promise
  const rowsByPage = new Map<number, Array<{ y: number; text: string }>>()
  for (const pageNo of tocPageNos) {
    const page = await doc.getPage(pageNo)
    const tc = await page.getTextContent()
    const rows = new Map<
      number,
      { y: number; parts: Array<{ x: number; str: string }> }
    >()
    for (const it of tc.items) {
      if (!it.str?.trim() || !it.transform) continue
      const x = it.transform[4] ?? 0
      const y = it.transform[5] ?? 0
      const key = Math.round(y)
      let r = rows.get(key)
      if (!r) {
        r = { y, parts: [] }
        rows.set(key, r)
      }
      r.parts.push({ x, str: it.str })
    }
    rowsByPage.set(
      pageNo,
      [...rows.values()].map(r => ({
        y: r.y,
        text: norm(
          r.parts
            .sort((a, b) => a.x - b.x)
            .map(p => p.str)
            .join("")
        ),
      }))
    )
  }

  const pdf = await PDFDocument.load(new Uint8Array(Buffer.from(mergedBytes)))
  const pages = pdf.getPages()
  let stamped = 0
  const warnings: string[] = []

  for (const e of toc) {
    const lp = pageMap[e.slug]
    if (lp == null) {
      warnings.push(`${e.slug}: no content page found`)
      continue
    }
    const label = norm(e.label).slice(0, 40)
    let foundY: number | null = null
    let foundPageNo: number | null = null
    for (const pageNo of tocPageNos) {
      const row = rowsByPage
        .get(pageNo)
        ?.find(r => label && r.text.includes(label))
      if (row) {
        foundY = row.y
        foundPageNo = pageNo
        break
      }
    }
    if (foundY == null || foundPageNo == null) {
      warnings.push(`${e.slug}: TOC row not located`)
      continue
    }
    const targetPhysical = coverPages + tocPages + lp
    const targetPage = pages[targetPhysical - 1]
    const tocPage = pages[foundPageNo - 1]
    if (!targetPage || !tocPage) {
      warnings.push(`${e.slug}: target page ${targetPhysical} out of range`)
      continue
    }
    const width = tocPage.getWidth()
    const annot = pdf.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [36, foundY - 4, width - 36, foundY + 13],
      Border: [0, 0, 0],
      Dest: [targetPage.ref, PDFName.of("Fit")],
    })
    const ref = pdf.context.register(annot)
    let annots = tocPage.node.get(PDFName.of("Annots"))
    if (!(annots instanceof PDFArray)) {
      annots = pdf.context.obj([])
      tocPage.node.set(PDFName.of("Annots"), annots)
    }
    ;(annots as { push(ref: unknown): void }).push(ref)
    stamped++
  }

  return { bytes: Buffer.from(await pdf.save()), stamped, warnings }
}

// ── public API ──────────────────────────────────────────────────────

/**
 * Render canvas HTML to a bible-grade PDF: branded front cover(s) + clickable
 * TOC with real page numbers + numbered content with a running header/footer +
 * optional back pages (3e/4e de couverture).
 */
export async function renderDocumentPdf(
  opts: DocumentOptions
): Promise<DocumentResult> {
  const levels = opts.tocLevels ?? [1, 2]
  // The cover is rendered as its own full-bleed part below. A caller's `cover`
  // flag must NOT leak into the content/TOC geometry — `pageCssFor` would emit
  // `@page :first { margin: 0 }`, and since the content and TOC each render as a
  // STANDALONE pdf starting at page 1, that would zero THEIR first page's margin
  // (TOC text hugging the border, content page 1 full-bleed). Strip it here.
  const specIn: PageSpec = { ...opts.pageSpec }
  delete specIn.cover
  const baseSpec: PageSpec = {
    size: "A4",
    orientation: "portrait",
    margin: "18mm",
    ...specIn,
  }
  const warnings: string[] = []

  // 1. headings → TOC + injected ids
  const { html: contentWithIds, toc } = extractToc(
    opts.contentHtml,
    levels,
    opts.tocExclude
  )

  // 2. content render (CDP: page numbers from 1, running header/footer).
  // Geometry only here — the header/footer live on the renderer, not @page CSS.
  const contentSpec: PageSpec = { ...baseSpec, pageNumbers: true }
  const contentRenderer = cdpChromeRenderer({
    header: opts.header,
    footer: opts.footer,
    pageNumbers: true,
    pageNumbersSlot: opts.pageNumbersSlot,
    chrome: opts.chrome,
  })
  const contentPdf = await contentRenderer.toPdf(
    applyPageCss(contentWithIds, pageCssFor(contentSpec)),
    { scale: opts.scale }
  )

  // 3. locate each heading's page
  const pageMap = toc.length ? await extractPageMap(contentPdf, toc) : {}
  for (const e of toc)
    if (pageMap[e.slug] == null) warnings.push(`${e.slug}: page not located`)

  // 4. TOC + cover render(s) (unnumbered — a plain CDP pass, no header/footer).
  //    Front covers (1re/2e) go before the TOC; back pages (3e/4e) after content.
  const plain = cdpChromeRenderer({ chrome: opts.chrome })
  const tocCss = pageCssFor(baseSpec)
  const tocPdf = toc.length
    ? await plain.toPdf(
        buildTocHtml(
          toc,
          pageMap,
          opts.tocTitle ?? "Contents",
          opts.tocCss,
          tocCss,
          opts.tocHead
        )
      )
    : null
  const fullBleedCss = pageCssFor({ ...baseSpec, margin: "0", cover: true })
  const renderFullBleed = (
    html: string | string[] | undefined
  ): Promise<Buffer[]> => {
    const list = html == null ? [] : Array.isArray(html) ? html : [html]
    return Promise.all(
      list.map(h => plain.toPdf(applyPageCss(h, fullBleedCss)))
    )
  }
  const coverPdfs = await renderFullBleed(opts.coverHtml)
  const backPdfs = await renderFullBleed(opts.backHtml)

  // 5. merge covers + TOC + content + back pages
  const order = [...coverPdfs, tocPdf, contentPdf, ...backPdfs].filter(
    (b): b is Buffer => b != null
  )
  if (order.length === 1) {
    // content only — no covers, no TOC, no back: nothing to merge/stamp.
    return {
      bytes: contentPdf,
      pages: await countPages(contentPdf),
      toc,
      pageMap,
      warnings,
    }
  }
  const { bytes: merged, counts } = await mergePdfs(order)
  // counts align to `order`: [covers…, toc?, content, back…].
  const coverPages = counts
    .slice(0, coverPdfs.length)
    .reduce((a, b) => a + b, 0)
  const tocPages = tocPdf ? (counts[coverPdfs.length] ?? 0) : 0

  // 6. re-stamp clickable TOC links
  if (!tocPdf) {
    return {
      bytes: merged,
      pages: await countPages(merged),
      toc,
      pageMap,
      warnings,
    }
  }
  const stamp = await stampTocLinks(merged, toc, pageMap, coverPages, tocPages)
  warnings.push(...stamp.warnings)
  return {
    bytes: stamp.bytes,
    pages: await countPages(stamp.bytes),
    toc,
    pageMap,
    warnings,
  }
}

/** Page count via pdf-lib (cheap — no render). */
async function countPages(pdf: Buffer): Promise<number> {
  const { PDFDocument } = await loadPdfLib()
  const doc = await PDFDocument.load(new Uint8Array(Buffer.from(pdf)))
  return doc.getPageIndices().length
}
