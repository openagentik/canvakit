/**
 * Self-contained smoke test for the scenes stage — no naia, no server.
 *
 * Renders two scenes (`hero-split`, `cta-card`) with headless Chrome and
 * asserts a deterministic timeline (durations declared, not measured), two
 * real non-empty mp4 clips, AND that each clip's actual ffprobe playback
 * duration matches its declared duration — this is the assertion the old
 * screencast-based capture (`Page.startScreencast` emits only 2-3 paint
 * frames for a static page) could not pass. Skipped (not failed) when no
 * Chrome is resolvable so CI without a browser stays green; it runs for
 * real wherever Chrome is installed.
 */

import { execFileSync } from "node:child_process"
import { existsSync, statSync } from "node:fs"

import { describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "../../core/index.js"
import { findChrome } from "../../browser/index.js"
import { renderScenes } from "../index.js"

function ffprobeDurationMs(path: string): number {
  const out = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    path,
  ]).toString()
  return Number.parseFloat(out.trim()) * 1000
}

const chrome = findChrome()

// The capture also transcodes through ffmpeg/ffprobe: skip when either is absent.
function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}
const ffmpegAvailable = hasFfmpeg()

describe.skipIf(!chrome || !ffmpegAvailable)("renderScenes (smoke)", () => {
  it("renders two scenes with a deterministic timeline and real mp4 clips", async () => {
    const brand: Brand = { tokens: { accent: "#5B8CFF" } }
    const items: SceneItem[] = [
      {
        kind: "scene",
        id: "intro",
        template: "hero-split",
        data: { title: "Naia", subtitle: "x" },
        duration: 800,
      },
      {
        kind: "scene",
        id: "outro",
        template: "cta-card",
        data: { title: "Go" },
        duration: 600,
      },
    ]

    const result = await renderScenes(items, brand, 0)

    expect(result.timeline).toHaveLength(2)
    const [intro, outro] = result.timeline
    if (!intro || !outro) throw new Error("expected two measured timeline items")

    expect(intro).toEqual({ id: "intro", kind: "scene", startMs: 0, endMs: 800 })
    expect(outro).toEqual({ id: "outro", kind: "scene", startMs: 800, endMs: 1400 })

    expect(result.clipPaths).toHaveLength(2)
    for (const clipPath of result.clipPaths) {
      expect(existsSync(clipPath)).toBe(true)
      expect(statSync(clipPath).size).toBeGreaterThan(0)
    }

    const TOLERANCE_MS = 150
    const [introClip, outroClip] = result.clipPaths
    if (!introClip || !outroClip) throw new Error("expected two clip paths")

    const introDurationMs = ffprobeDurationMs(introClip)
    expect(introDurationMs).toBeGreaterThanOrEqual(800 - TOLERANCE_MS)
    expect(introDurationMs).toBeLessThanOrEqual(800 + TOLERANCE_MS)

    const outroDurationMs = ffprobeDurationMs(outroClip)
    expect(outroDurationMs).toBeGreaterThanOrEqual(600 - TOLERANCE_MS)
    expect(outroDurationMs).toBeLessThanOrEqual(600 + TOLERANCE_MS)
  }, 60000)
})
