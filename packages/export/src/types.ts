/**
 * Export types — the artifact layer over a canvakit render.
 *
 * A canvakit render produces an HTML string (the generate half lives in
 * `@canvakit/core` and stays format-agnostic). This layer turns that HTML into a
 * downloadable ARTIFACT in one of four formats, behind a small pluggable seam so
 * the same call runs on a dev/bureau box (local system Chrome) or in a container
 * (a bundled chromium the caller injects).
 */

import type { Medium, PageSpec } from "@canvakit/core"

/**
 * The artifact a caller wants out of a render.
 *   - html / html-zip : the document, raw or as a self-contained bundle
 *   - png / pdf       : pixels / a paginated document (needs a Chrome renderer)
 *   - docx            : an editable Word document (pure — no browser; lawyers
 *                       live in Word)
 *   - text            : an LLM-readable markdown/plain-text projection of the
 *                       canvas (an `llms.txt` for a canvas) — agent-facing, pure
 *   - email-html      : the document with its `<style>` blocks inlined onto the
 *                       elements they match (email clients strip `<style>`) —
 *                       pure
 */
export type ExportFormat =
  | "html"
  | "html-zip"
  | "png"
  | "pdf"
  | "docx"
  | "text"
  | "email-html"

/** Page options for the pixel/PDF formats (passed to the Chrome renderer). */
export interface PageOptions {
  /** Paper size for PDF (default A4). */
  format?: "A4" | "Letter"
  /** Landscape orientation (PDF). */
  landscape?: boolean
  /** Device scale factor (PNG sharpness / PDF scale). */
  scale?: number
  /** Virtual-time budget in ms — lets fonts/images settle before capture
   *  (default 1200). */
  waitMs?: number
  /** Print background colors/images (PDF; default true here — reports are
   *  designed with backgrounds). */
  background?: boolean
}

/**
 * The headless-Chrome seam — the only part that needs a browser. One HTML load
 * can serve both `toPdf` and `toPng`. Ship a `localChromeRenderer` (discovers
 * system Chrome) and accept an injected one (a bundled chromium / puppeteer /
 * playwright) for environments without a system browser.
 */
export interface ChromeRenderer {
  toPdf(html: string, page?: PageOptions): Promise<Buffer>
  toPng(html: string, page?: PageOptions): Promise<Buffer>
}

/** A fetched asset for the html-zip bundle (bytes + mime), or null to skip. */
export interface FetchedAsset {
  bytes: Buffer
  mime?: string
}

/**
 * Document-assembly knobs for a `document`-medium PDF (cover + TOC + page
 * numbers, via {@link renderDocumentPdf}). The TOC and page numbers are always
 * produced; only the cover is opt-in.
 */
export interface DocumentExportOptions {
  /**
   * Cover page. A string is used verbatim as the cover HTML; `true` generates a
   * branded cover from {@link ExportOptions.name} (and {@link DocumentExportOptions.coverSubtitle});
   * `false` / omitted = no cover.
   */
  cover?: string | boolean
  /** Subtitle for the auto-generated cover (e.g. a guild name or date). */
  coverSubtitle?: string
  /** TOC heading (default "Contents"). */
  tocTitle?: string
  /** Heading levels to include in the TOC (default [1, 2]). */
  tocLevels?: number[]
}

/** Options for {@link exportHtml}. */
export interface ExportOptions {
  /**
   * Which artifact to produce. Optional when {@link ExportOptions.medium} is
   * set — the medium supplies a default format (web → html-zip, document /
   * presentation → pdf, image → png). An explicit `format` always wins.
   */
  format?: ExportFormat
  /**
   * The canvas's intended output medium (see `@canvakit/core`'s `Medium`). When
   * set, it supplies the default `format` and the page geometry (a `@page` rule
   * injected for pdf). `exportCanvas` fills this from `frontmatter.medium`
   * automatically; pass it to `exportHtml` for an already-rendered document.
   */
  medium?: Medium
  /**
   * Page-geometry override (frontmatter `page` shape). Overrides the medium's
   * default size / orientation / margin. `exportCanvas` fills it from
   * `frontmatter.page`. For a `document`, its `header`/`footer` become the
   * running header/footer.
   */
  pageSpec?: PageSpec
  /**
   * Document-assembly options. When the resolved medium is `document` (or this
   * object is present) and the format resolves to `pdf`, the export is built by
   * {@link renderDocumentPdf} — a branded cover + a clickable TOC with real page
   * numbers + running header/footer — instead of the single-pass renderer
   * (Chrome can only produce those via CDP, never from CSS). Header/footer come
   * from {@link ExportOptions.pageSpec}.
   */
  document?: DocumentExportOptions
  /** Base filename (no extension); the artifact appends the right one. Default
   *  "canvas". */
  name?: string
  /** Page options for the `png`/`pdf` formats. */
  page?: PageOptions
  /** The Chrome renderer for `png`/`pdf`. Defaults to the resolver (injection >
   *  CANVAKIT_RENDERER env > local system Chrome). */
  renderer?: ChromeRenderer
  /** Binary path for the default local engine (else CANVAKIT_CHROME / discovery). */
  chrome?: string
  /**
   * For `html-zip`: fetch a referenced asset (image/stylesheet/script) so the
   * bundle is self-contained. Defaults to a `fetch`-backed loader. Return null to
   * leave a reference remote (the default loader does this on any error, so a
   * failed image never fails the export). Inject a stub for offline/tests.
   */
  fetchAsset?: (url: string) => Promise<FetchedAsset | null>
}

/** The produced artifact — bytes + how to serve/name them. */
export interface ExportArtifact {
  format: ExportFormat
  bytes: Buffer
  mime: string
  /** Suggested download filename, with extension. */
  filename: string
}
