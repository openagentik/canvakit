/**
 * @canvakit/export — turn a canvakit render into a downloadable artifact:
 * HTML, a self-contained HTML zip, a PNG, or a paginated PDF.
 *
 * Generation lives in `@canvakit/core` (format-agnostic); this is the artifact
 * layer on top. The pixel/PDF formats go through a pluggable {@link ChromeRenderer}
 * — system Chrome by default, an injected bundled-chromium in a container.
 */

export {
  exportHtml,
  exportCanvas,
  noopFilesystem,
  type ExportCanvasInput,
  type ExportCanvasResult,
} from "./export.js"
export { localChromeRenderer, findChrome } from "./chrome.js"
export {
  cdpChromeRenderer,
  type CdpRendererOptions,
  type HeaderFooter,
  type Slot,
} from "./cdp.js"
export { resolveRenderer, type ResolveRendererOptions } from "./renderer.js"
export {
  renderDocumentPdf,
  matchKey,
  type DocumentOptions,
  type DocumentResult,
  type DocumentTocEntry,
} from "./document.js"
export { htmlToZip, extractAssetUrls } from "./zip.js"
export { htmlToText } from "./text.js"
export { htmlToEmail } from "./email.js"
export {
  mediumDefaults,
  mergePageSpec,
  resolvePageSize,
  pageCssFor,
  wantsDocumentChrome,
  applyPageCss,
  type MediumDefaults,
} from "./medium.js"
export { titleize, autoCoverHtml, resolveCover } from "./cover.js"
export type {
  ExportFormat,
  PageOptions,
  ChromeRenderer,
  FetchedAsset,
  ExportOptions,
  ExportArtifact,
  DocumentExportOptions,
} from "./types.js"
// Re-export the medium vocabulary from core so consumers get it from one place.
export type { Medium, PageSpec } from "@canvakit/core"
