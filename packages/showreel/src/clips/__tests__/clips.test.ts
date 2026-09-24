/**
 * Pure unit tests for the `clips` stage — `resolveClipSrc`'s path
 * resolution and `computeTrimWindow`'s arithmetic/validation, both
 * synchronous and I/O-free. `measureClip`'s missing-file guard is also
 * covered here since it fails before ever shelling out to ffprobe; its
 * happy path (and the "unreadable file" ffprobe-failure mode) is covered by
 * the gated `clips.ffprobe.test.ts` instead.
 */

import { join } from "node:path"
import { describe, expect, it } from "vitest"

import type { ClipItem } from "../../core/index.js"
import { computeTrimWindow, measureClip, resolveClipSrc } from "../index.js"

function clip(overrides: Partial<ClipItem> = {}): ClipItem {
  return { kind: "clip", id: "roll", src: "footage/roll.mp4", fit: "cover", ...overrides }
}

describe("resolveClipSrc", () => {
  it("resolves a relative src against the config file's directory", () => {
    const resolved = resolveClipSrc("footage/roll.mp4", "/configs/showreel-a")
    expect(resolved).toBe("/configs/showreel-a/footage/roll.mp4")
  })

  it("passes an absolute src through unchanged", () => {
    const resolved = resolveClipSrc("/assets/roll.mp4", "/configs/showreel-a")
    expect(resolved).toBe("/assets/roll.mp4")
  })

  it("normalizes '..' segments relative to the config directory", () => {
    const resolved = resolveClipSrc("../shared/roll.mp4", "/configs/showreel-a")
    expect(resolved).toBe("/configs/shared/roll.mp4")
  })
})

describe("computeTrimWindow", () => {
  it("defaults to the full measured duration when trim is absent", () => {
    const window = computeTrimWindow(clip(), 5000, "/tmp/roll.mp4")
    expect(window).toEqual({ startMs: 0, endMs: 5000 })
  })

  it("defaults only the missing bound when trim narrows one side", () => {
    expect(computeTrimWindow(clip({ trim: { startMs: 1000 } }), 5000, "/tmp/roll.mp4")).toEqual({
      startMs: 1000,
      endMs: 5000,
    })
    expect(computeTrimWindow(clip({ trim: { endMs: 3000 } }), 5000, "/tmp/roll.mp4")).toEqual({
      startMs: 0,
      endMs: 3000,
    })
  })

  it("narrows to an explicit [startMs, endMs) window inside the measured duration", () => {
    const window = computeTrimWindow(
      clip({ trim: { startMs: 1000, endMs: 4000 } }),
      5000,
      "/tmp/roll.mp4"
    )
    expect(window).toEqual({ startMs: 1000, endMs: 4000 })
  })

  it("throws naming the item id and path when trim.startMs is negative", () => {
    expect(() =>
      computeTrimWindow(clip({ trim: { startMs: -1 } }), 5000, "/tmp/roll.mp4")
    ).toThrow(/clip "roll": trim\.startMs \(-1\).*"\/tmp\/roll\.mp4"/)
  })

  it("throws when trim.startMs is at or past the measured duration", () => {
    expect(() =>
      computeTrimWindow(clip({ trim: { startMs: 5000 } }), 5000, "/tmp/roll.mp4")
    ).toThrow(/clip "roll": trim\.startMs \(5000\) is outside its measured duration \(5000ms\)/)
  })

  it("throws when trim.endMs exceeds the measured duration", () => {
    expect(() =>
      computeTrimWindow(clip({ trim: { endMs: 6000 } }), 5000, "/tmp/roll.mp4")
    ).toThrow(/clip "roll": trim\.endMs \(6000\) is outside its measured duration \(5000ms\)/)
  })

  it("throws when trim.endMs is not after trim.startMs", () => {
    expect(() =>
      computeTrimWindow(clip({ trim: { startMs: 2000, endMs: 2000 } }), 5000, "/tmp/roll.mp4")
    ).toThrow(/trim\.endMs \(2000\).*not after trim\.startMs \(2000\)/)

    expect(() =>
      computeTrimWindow(clip({ trim: { startMs: 3000, endMs: 1000 } }), 5000, "/tmp/roll.mp4")
    ).toThrow(/trim\.endMs \(1000\).*not after trim\.startMs \(3000\)/)
  })
})

describe("measureClip — missing file (no ffprobe reached)", () => {
  it("throws naming the item id and the resolved path", async () => {
    const configDir = "/tmp/showreel-clips-missing-does-not-exist"
    const item = clip({ src: "nope.mp4" })
    const resolvedPath = join(configDir, "nope.mp4")

    await expect(measureClip(item, 0, configDir)).rejects.toThrow(
      `clip "roll": source not found at "${resolvedPath}" (declared src "nope.mp4")`
    )
  })
})
