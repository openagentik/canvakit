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
export { resolveRenderer, type ResolveRendererOptions } from "./renderer.js"
export { htmlToZip, extractAssetUrls } from "./zip.js"
export type {
  ExportFormat,
  PageOptions,
  ChromeRenderer,
  FetchedAsset,
  ExportOptions,
  ExportArtifact,
} from "./types.js"
