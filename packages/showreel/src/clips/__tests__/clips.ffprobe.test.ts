/**
 * Gated integration test for `measureClip` — actually ffprobes a real
 * generated fixture file. Skipped (not failed) when ffmpeg/ffprobe aren't
 * resolvable, matching the `describe.skipIf(!ffmpegAvailable)` convention
 * used across this package's other real-render tests (e.g.
 * `assemble/__tests__/assemble.smoke.test.ts`, whose lavfi-generated
 * fixtures this mirrors) rather than gating on a pre-existing fixture file.
 */

import { execFileSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import type { ClipItem } from "../../core/index.js"
import { measureClip } from "../index.js"

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

/** A tiny real ~durationMs mp4, via ffmpeg's lavfi color source. */
function generateColorClip(dir: string, name: string, durationMs: number): string {
  const outPath = join(dir, name)
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    `color=c=blue:s=320x240:d=${String(durationMs / 1000)}`,
    outPath,
  ])
  return outPath
}

const ffmpegAvailable = hasFfmpeg()

describe.skipIf(!ffmpegAvailable)("measureClip (ffprobe integration)", () => {
  it("resolves src against configDir and measures the REAL duration via ffprobe", async () => {
    const configDir = mkdtempSync(join(tmpdir(), "showreel-clips-ffprobe-"))
    generateColorClip(configDir, "roll.mp4", 2000)

    const item: ClipItem = { kind: "clip", id: "roll", src: "roll.mp4", fit: "cover" }

    const resolved = await measureClip(item, 3000, configDir)

    expect(resolved.result.path).toBe(join(configDir, "roll.mp4"))
    expect(resolved.result.fit).toBe("cover")
    // real encode duration can wobble by a frame or two around the requested 2000ms
    const TOLERANCE_MS = 100
    expect(resolved.result.trim.startMs).toBe(0)
    expect(resolved.result.trim.endMs).toBeGreaterThanOrEqual(2000 - TOLERANCE_MS)
    expect(resolved.result.trim.endMs).toBeLessThanOrEqual(2000 + TOLERANCE_MS)
    expect(resolved.slot).toEqual({
      id: "roll",
      kind: "clip",
      startMs: 3000,
      endMs: 3000 + resolved.result.trim.endMs,
    })
  })

  it("narrows to an explicit trim window measured against the real duration", async () => {
    const configDir = mkdtempSync(join(tmpdir(), "showreel-clips-ffprobe-trim-"))
    generateColorClip(configDir, "roll.mp4", 4000)

    const item: ClipItem = {
      kind: "clip",
      id: "roll",
      src: "roll.mp4",
      fit: "contain",
      trim: { startMs: 500, endMs: 1500 },
    }

    const resolved = await measureClip(item, 0, configDir)

    expect(resolved.result.trim).toEqual({ startMs: 500, endMs: 1500 })
    expect(resolved.slot).toEqual({ id: "roll", kind: "clip", startMs: 0, endMs: 1000 })
  })

  it("throws naming the item id and path when ffprobe can't read a corrupt/unreadable file", async () => {
    const configDir = mkdtempSync(join(tmpdir(), "showreel-clips-ffprobe-corrupt-"))
    const badPath = join(configDir, "not-a-video.mp4")
    writeFileSync(badPath, "not a real video file", "utf8")

    const item: ClipItem = { kind: "clip", id: "roll", src: "not-a-video.mp4", fit: "cover" }

    await expect(measureClip(item, 0, configDir)).rejects.toThrow(
      `clip "roll": could not read/probe "${badPath}"`
    )
  })

  it("throws when trim.endMs exceeds the REAL measured duration", async () => {
    const configDir = mkdtempSync(join(tmpdir(), "showreel-clips-ffprobe-badtrim-"))
    generateColorClip(configDir, "roll.mp4", 1000)

    const item: ClipItem = {
      kind: "clip",
      id: "roll",
      src: "roll.mp4",
      fit: "cover",
      trim: { endMs: 9000 },
    }

    await expect(measureClip(item, 0, configDir)).rejects.toThrow(
      /trim\.endMs \(9000\) is outside its measured duration/
    )
  })
})
