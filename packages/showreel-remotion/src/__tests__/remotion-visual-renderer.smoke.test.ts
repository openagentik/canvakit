/**
 * Gated smoke test for `remotionVisualRenderer` — renders one real scene
 * through `@agstudio/render-core`'s Remotion runtime (bundle + renderMedia,
 * no mocks) and asserts the produced mp4's ffprobe duration matches the
 * scene's declared duration to the frame — the guarantee a screencast-based
 * capture can't make, and the reason this bridge exists.
 *
 * Skipped at runtime (`ctx.skip()`, not failed) when the Remotion browser
 * isn't locally available — `ensureBrowser`'s first-run download needs
 * network access this sandbox may not have; the adapter code itself is
 * still fully type-checked regardless of whether this smoke can execute.
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { ensureBrowser } from "@remotion/renderer"
import { describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "@canvakit/showreel"

import { remotionVisualRenderer } from "../renderer.js"

/**
 * Video-stream duration specifically (not the container `format=duration`)
 * — `renderMedia` muxes in a silent AAC track by default, and AAC's coarser
 * 1024-sample frame granularity pads the *container*'s duration past the
 * video's real frame-exact length. The video stream itself is what the
 * showreel's ffmpeg assembly stage actually splices against.
 */
function ffprobeVideoDurationMs(path: string): number {
  const out = execFileSync("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    path,
  ]).toString()
  return Number.parseFloat(out.trim()) * 1000
}

describe("remotionVisualRenderer (smoke)", () => {
  it(
    "renders ShowreelScene to a frame-exact mp4 matching the declared duration",
    async ctx => {
      let browserPath: string
      try {
        const status = await ensureBrowser({})
        if (!("path" in status)) {
          ctx.skip()
          return
        }
        browserPath = status.path
      } catch {
        ctx.skip()
        return
      }
      if (!existsSync(browserPath)) {
        ctx.skip()
        return
      }

      const outDir = mkdtempSync(join(tmpdir(), "showreel-remotion-smoke-"))
      try {
        const brand: Brand = { tokens: { accent: "#5B8CFF" } }
        const item: SceneItem = {
          kind: "scene",
          id: "intro",
          template: "hero-split",
          data: { title: "Naia", subtitle: "Frame-exact" },
          duration: 1000,
        }

        const renderer = remotionVisualRenderer({ outDir })
        const clip = await renderer.renderScene(item, brand)

        expect(clip.durationMs).toBe(1000)
        expect(existsSync(clip.clipPath)).toBe(true)

        const measuredMs = ffprobeVideoDurationMs(clip.clipPath)
        // frame-exact: at 30fps, 1000ms == 30 frames, exactly — a tight
        // epsilon only for ffprobe's own float rounding, not a tolerance
        // window like the screencast-based capture stage needs.
        expect(measuredMs).toBeCloseTo(1000, 0)
      } finally {
        rmSync(outDir, { recursive: true, force: true })
      }
    },
    120_000
  )
})
