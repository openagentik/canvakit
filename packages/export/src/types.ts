/**
 * Export types — the artifact layer over a canvakit render.
 *
 * A canvakit render produces an HTML string (the generate half lives in
 * `@canvakit/core` and stays format-agnostic). This layer turns that HTML into a
 * downloadable ARTIFACT in one of four formats, behind a small pluggable seam so
 * the same call runs on a dev/bureau box (local system Chrome) or in a container
 * (a bundled chromium the caller injects).
 */

/** The artifact a caller wants out of a render. */
export type ExportFormat = "html" | "html-zip" | "png" | "pdf"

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

/** Options for {@link exportHtml}. */
export interface ExportOptions {
  /** Which artifact to produce. */
  format: ExportFormat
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
