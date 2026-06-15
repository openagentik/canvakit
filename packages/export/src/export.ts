/**
 * exportHtml / exportCanvas — the artifact dispatch over a canvakit render.
 *
 *   exportCanvas(renderInput, { format })   render via @canvakit/core, then export
 *   exportHtml(htmlString,   { format })    export an already-rendered document
 *
 * Generation stays in `@canvakit/core` (format-agnostic — it emits an HTML
 * string); this picks the artifact: raw `html`, a self-contained `html-zip`, a
 * `png`, or a paginated `pdf`. The pixel/PDF formats go through a
 * {@link ChromeRenderer} (system Chrome by default), so they're the only ones
 * that need a browser; `html`/`html-zip` are pure.
 */

import {
  render,
  type FilesystemLike,
  type ParsedRenderResult,
  type RenderInput,
} from "@canvakit/core"

import { localChromeRenderer } from "./chrome.js"
import { htmlToZip } from "./zip.js"
import type { ExportArtifact, ExportOptions } from "./types.js"

/** No-op filesystem — a template with no `file`/`query` sources or `imports`
 *  never touches it, but `render` requires one. The default for {@link exportCanvas}. */
export const noopFilesystem: FilesystemLike = {
  readFile: async () => "",
  readdir: async () => [],
  exists: async () => false,
  writeFile: async () => {},
}

/** Turn a rendered HTML document into the requested artifact. */
export async function exportHtml(
  html: string,
  opts: ExportOptions
): Promise<ExportArtifact> {
  const name = opts.name ?? "canvas"
  switch (opts.format) {
    case "html":
      return {
        format: "html",
        bytes: Buffer.from(html, "utf8"),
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
    case "png": {
      const renderer = opts.renderer ?? localChromeRenderer()
      return {
        format: "png",
        bytes: await renderer.toPng(html, opts.page),
        mime: "image/png",
        filename: `${name}.png`,
      }
    }
    case "pdf": {
      const renderer = opts.renderer ?? localChromeRenderer()
      return {
        format: "pdf",
        bytes: await renderer.toPdf(html, opts.page),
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

/** Render a canvakit template via `@canvakit/core`, then export the result. */
export async function exportCanvas(
  input: ExportCanvasInput,
  opts: ExportOptions
): Promise<ExportCanvasResult> {
  const res = await render({
    ...input,
    filesystem: input.filesystem ?? noopFilesystem,
  })
  const artifact = await exportHtml(res.body, opts)
  return {
    ...artifact,
    warnings: res.warnings,
    statuses: res.statuses,
    meta: res.meta,
  }
}
