/**
 * exportHtml / exportCanvas — the artifact dispatch over a canvakit render.
 *
 *   exportCanvas(renderInput, opts?)   render via @canvakit/core, then export
 *   exportHtml(htmlString,   opts)     export an already-rendered document
 *
 * Generation stays in `@canvakit/core` (format-agnostic — it emits an HTML
 * string); this picks the artifact:
 *   - `html` / `html-zip` — the document, raw or self-contained (pure)
 *   - `text`              — an LLM-readable markdown projection (pure)
 *   - `png` / `pdf`       — pixels / a paginated doc via a {@link ChromeRenderer}
 *
 * The canvas's `medium` (web / document / presentation / image) supplies a
 * default `format` and the page geometry (an injected `@page` rule). For a
 * `document` with running header / footer / page numbers / a TOC, see the
 * `document` renderer (`renderDocumentPdf`) — Chrome only produces those via
 * CDP, never from CSS on the single-pass renderer.
 */

import {
  render,
  type FilesystemLike,
  type ParsedRenderResult,
  type RenderInput,
} from "@canvakit/core"

import { resolveRenderer } from "./renderer.js"
import { cdpChromeRenderer } from "./cdp.js"
import { renderDocumentPdf } from "./document.js"
import { resolveCover } from "./cover.js"
import { htmlToZip } from "./zip.js"
import { htmlToText } from "./text.js"
import { htmlToEmail } from "./email.js"
import { toDocx, headerFooterText } from "./docx.js"
import {
  applyPageCss,
  mediumDefaults,
  mergePageSpec,
  pageCssFor,
  wantsDocumentChrome,
} from "./medium.js"
import type { Medium, PageSpec } from "@canvakit/core"
import type {
  ChromeRenderer,
  DocumentExportOptions,
  ExportArtifact,
  ExportFormat,
  ExportOptions,
  PageOptions,
} from "./types.js"

/** No-op filesystem — a template with no `file`/`query` sources or `imports`
 *  never touches it, but `render` requires one. The default for {@link exportCanvas}. */
export const noopFilesystem: FilesystemLike = {
  readFile: async () => "",
  readdir: async () => [],
  exists: async () => false,
  writeFile: async () => {},
}

/** Options resolved against the canvas's `medium` — explicit fields always win. */
interface ResolvedExport {
  format: ExportFormat
  name: string
  page: PageOptions
  /** Merged page geometry + chrome (medium default ⊕ explicit pageSpec). */
  pageSpec: PageSpec | undefined
  /** `@page` geometry/cover CSS to inject for `pdf` (null otherwise). */
  pageCss: string | null
}

/**
 * Fold `medium` into concrete export options: the medium supplies a default
 * `format`, renderer flags, and page geometry; an explicit `format` / `page` /
 * `pageSpec` overrides field-by-field.
 */
function resolveExport(opts: ExportOptions): ResolvedExport {
  const md = opts.medium ? mediumDefaults(opts.medium) : null
  const format = opts.format ?? md?.format
  if (!format) {
    throw new Error(
      "exportHtml: `format` is required (or set `medium`, which supplies one)."
    )
  }
  const page: PageOptions = { ...(md?.page ?? {}), ...(opts.page ?? {}) }
  const pageSpec = mergePageSpec(md?.pageSpec, opts.pageSpec)
  // Geometry/cover CSS only applies to the paginated `pdf` artifact.
  const pageCss = format === "pdf" ? pageCssFor(pageSpec) : null
  return { format, name: opts.name ?? "canvas", page, pageSpec, pageCss }
}

/** True when a remote browser-service endpoint is configured (see
 *  `ensureRenderEndpoint` in host apps) — canvakit should target it over CDP
 *  instead of spawning a local Chrome that container deployments don't have. */
function wantsRemoteBrowser(): boolean {
  return Boolean(process.env.CANVAKIT_BROWSER_WS_ENDPOINT?.trim())
}

/**
 * Pick the renderer for a `pdf`: an injected renderer always wins; otherwise a
 * spec asking for document chrome (running header/footer/page numbers), an
 * explicit `page.scale` (print-time shrink-to-fit — only CDP's
 * `Page.printToPDF` honours it; the CLI `--print-to-pdf` has no equivalent
 * flag, and CSS `zoom`/`transform` never reach the print-layout pass at all),
 * a configured remote browser endpoint, or `CANVAKIT_RENDERER=cdp` — selects
 * the CDP renderer, built with those header/footer/page-number directives.
 * Else the env/CLI default from {@link resolveRenderer}.
 */
function pdfRenderer(
  opts: ExportOptions,
  pageSpec: PageSpec | undefined
): ChromeRenderer {
  if (opts.renderer) return opts.renderer
  const env = process.env.CANVAKIT_RENDERER?.trim().toLowerCase()
  const wantsScale = opts.page?.scale != null && opts.page.scale !== 1
  if (
    env === "cdp" ||
    wantsDocumentChrome(pageSpec) ||
    wantsScale ||
    wantsRemoteBrowser()
  ) {
    return cdpChromeRenderer({
      header: pageSpec?.header,
      footer: pageSpec?.footer,
      pageNumbers: pageSpec?.pageNumbers,
      chrome: opts.chrome,
    })
  }
  return resolveRenderer(opts)
}

/**
 * Pick the renderer for a `png`: injected renderer wins; a configured remote
 * browser endpoint or `CANVAKIT_RENDERER=cdp` selects the CDP renderer (the
 * png format has no document chrome, so no header/footer/page-numbers here).
 * Else the env/CLI default from {@link resolveRenderer}.
 */
function pngRenderer(opts: ExportOptions): ChromeRenderer {
  if (opts.renderer) return opts.renderer
  const env = process.env.CANVAKIT_RENDERER?.trim().toLowerCase()
  if (env === "cdp" || wantsRemoteBrowser()) {
    return cdpChromeRenderer({ chrome: opts.chrome })
  }
  return resolveRenderer(opts)
}

/**
 * A `document`-medium PDF (or any export carrying `document` options) is built
 * by the full {@link renderDocumentPdf} assembly — cover + clickable TOC with
 * real page numbers + running header/footer — not the single-pass renderer.
 */
function wantsDocument(opts: ExportOptions, format: ExportFormat): boolean {
  // An explicitly injected renderer wins (single-pass, as in `pdfRenderer`): the
  // document engine drives its own CDP renderer and can't use an injected one,
  // so injecting a renderer opts out of the cover/TOC assembly.
  if (opts.renderer) return false
  return (
    format === "pdf" && (opts.medium === "document" || opts.document != null)
  )
}

/** Build a `document` PDF (cover + TOC + page numbers) via the document engine. */
async function exportDocumentPdf(
  html: string,
  opts: ExportOptions,
  pageSpec: PageSpec | undefined,
  name: string,
  page: PageOptions
): Promise<Buffer> {
  const doc: DocumentExportOptions = opts.document ?? {}
  const { bytes } = await renderDocumentPdf({
    contentHtml: html,
    coverHtml: resolveCover(doc.cover, name, doc.coverSubtitle),
    tocTitle: doc.tocTitle,
    tocLevels: doc.tocLevels,
    header: pageSpec?.header,
    footer: pageSpec?.footer,
    pageSpec,
    chrome: opts.chrome,
    scale: page.scale,
  })
  return bytes
}

/** Turn a rendered HTML document into the requested artifact. */
export async function exportHtml(
  html: string,
  opts: ExportOptions
): Promise<ExportArtifact> {
  const { format, name, page, pageSpec, pageCss } = resolveExport(opts)
  switch (format) {
    case "html":
      return {
        format: "html",
        bytes: Buffer.from(html, "utf8"),
        mime: "text/html; charset=utf-8",
        filename: `${name}.html`,
      }
    case "text":
      return {
        format: "text",
        bytes: Buffer.from(htmlToText(html), "utf8"),
        mime: "text/markdown; charset=utf-8",
        filename: `${name}.txt`,
      }
    case "email-html":
      return {
        format: "email-html",
        bytes: Buffer.from(htmlToEmail(html), "utf8"),
        mime: "text/html; charset=utf-8",
        filename: `${name}.html`,
      }
    case "html-zip":
      return {
        format: "html-zip",
        bytes: await htmlToZip(html, opts),
        mime: "application/zip",
        filename: `${name}.zip`,
      }
    case "docx": {
      // Mirrors the pdf `document` composition, minus the page-number bake:
      // the resolved cover is prepended as the first page; the running
      // header/footer + page numbers come from the pageSpec (which the
      // `document` medium defaults, like pdf). No TOC — Word owns pagination,
      // so a Word-native TOC is the right tool there.
      const doc: DocumentExportOptions | undefined =
        opts.medium === "document" || opts.document != null
          ? (opts.document ?? {})
          : undefined
      return {
        format: "docx",
        bytes: await toDocx(html, {
          title: name,
          cover: doc
            ? resolveCover(doc.cover, name, doc.coverSubtitle)
            : undefined,
          header: headerFooterText(pageSpec?.header),
          footer: headerFooterText(pageSpec?.footer),
          pageNumbers: pageSpec?.pageNumbers ?? doc != null,
          orientation: pageSpec?.orientation,
        }),
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename: `${name}.docx`,
      }
    }
    case "png": {
      const renderer = pngRenderer(opts)
      return {
        format: "png",
        bytes: await renderer.toPng(html, page),
        mime: "image/png",
        filename: `${name}.png`,
      }
    }
    case "pdf": {
      // `document` medium → the full cover + TOC + page-number assembly.
      if (wantsDocument(opts, format)) {
        return {
          format: "pdf",
          bytes: await exportDocumentPdf(html, opts, pageSpec, name, page),
          mime: "application/pdf",
          filename: `${name}.pdf`,
        }
      }
      const renderer = pdfRenderer(opts, pageSpec)
      return {
        format: "pdf",
        bytes: await renderer.toPdf(applyPageCss(html, pageCss), page),
        mime: "application/pdf",
        filename: `${name}.pdf`,
      }
    }
  }
}

/** A canvakit render input with `filesystem` optional (defaults to no-op). */
export type ExportCanvasInput = Omit<RenderInput, "filesystem"> & {
  filesystem?: FilesystemLike
}

/** An export artifact plus the render's diagnostics (warnings/statuses/meta). */
export type ExportCanvasResult = ExportArtifact &
  Pick<ParsedRenderResult, "warnings" | "statuses" | "meta">

/**
 * Render a canvakit template via `@canvakit/core`, then export the result. The
 * template's `medium` / `page` frontmatter become the export defaults (so a
 * `medium: document` template exports a paginated PDF without the caller
 * restating it); an explicit `opts.format` / `medium` / `pageSpec` still wins.
 */
export async function exportCanvas(
  input: ExportCanvasInput,
  opts: ExportOptions = {}
): Promise<ExportCanvasResult> {
  const res = await render({
    ...input,
    filesystem: input.filesystem ?? noopFilesystem,
  })
  const merged: ExportOptions = {
    ...opts,
    medium: opts.medium ?? res.frontmatter?.medium,
    pageSpec: opts.pageSpec ?? res.frontmatter?.page,
  }
  const artifact = await exportHtml(res.body, merged)
  return {
    ...artifact,
    warnings: res.warnings,
    statuses: res.statuses,
    meta: res.meta,
  }
}
