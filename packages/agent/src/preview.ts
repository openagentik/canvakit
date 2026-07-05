/**
 * `previewOf` — the shared PNG-preview helper for DECLARATIVE plugins.
 *
 * A declarative plugin's `render` is `exportCanvas({...}, { format: <pdf|png> })`;
 * its `preview` is the SAME render input with `format: "png"` forced — no
 * puppeteer of the engine's own, `@canvakit/export`'s existing Chrome
 * renderer already does pixels. Code plugins (video/showreel) don't use
 * this helper — they implement `preview` however makes sense for their own
 * pipeline (e.g. a single representative frame).
 */

import { exportCanvas, type ExportCanvasInput } from "@canvakit/export"

/**
 * Render `input` (the same shape a declarative plugin passes to
 * `exportCanvas` for its real artifact) to a PNG and return the bytes.
 * `overrides` lets a plugin tweak page options for the preview specifically
 * (e.g. a lower `scale` for a faster critique loop) without affecting the
 * real render.
 */
export async function previewOf(
  input: ExportCanvasInput,
  overrides: Parameters<typeof exportCanvas>[1] = {}
): Promise<Buffer> {
  const result = await exportCanvas(input, { ...overrides, format: "png" })
  return result.bytes
}
