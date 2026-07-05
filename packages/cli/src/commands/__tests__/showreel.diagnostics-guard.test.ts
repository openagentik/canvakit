/**
 * `showreel.ts`'s diagnostics helpers — `ffprobeDurationMs`/`probeVolumeDb`
 * must fail LOUDLY (a clear `ProbeError`, never a silently-parsed `NaN`)
 * when the underlying `spawnSync` errors or exits non-zero, and
 * `computeMasterTotalMs` must guard the empty-timeline case (would
 * otherwise be `Math.max()` === `-Infinity`) instead of printing a
 * nonsensical duration. `node:child_process` is mocked — no real
 * ffprobe/ffmpeg involved.
 */

import type { SpawnSyncReturns } from "node:child_process"

import { describe, expect, it, vi } from "vitest"

import type { MeasuredTimeline } from "@canvakit/showreel"

const spawnSyncMock = vi.fn<() => SpawnSyncReturns<string>>()

vi.mock("node:child_process", async importOriginal => {
  const actual = await importOriginal<typeof import("node:child_process")>()
  return {
    ...actual,
    spawnSync: (): SpawnSyncReturns<string> => spawnSyncMock(),
  }
})

const { ffprobeDurationMs, probeVolumeDb, computeMasterTotalMs, ProbeError } = await import(
  "../showreel.js"
)

function fakeResult(overrides: Partial<SpawnSyncReturns<string>>): SpawnSyncReturns<string> {
  return {
    pid: 1,
    output: [null, "", ""],
    stdout: "",
    stderr: "",
    status: 0,
    signal: null,
    error: undefined,
    ...overrides,
  }
}

describe("ffprobeDurationMs", () => {
  it("throws a clear ProbeError when spawnSync reports an error (binary missing)", () => {
    spawnSyncMock.mockReturnValue(fakeResult({ error: new Error("spawnSync ffprobe ENOENT") }))

    expect(() => ffprobeDurationMs("/fake/video.mp4")).toThrow(ProbeError)
    expect(() => ffprobeDurationMs("/fake/video.mp4")).toThrow(/not available or failed to start/)
  })

  it("throws a clear ProbeError on non-zero exit instead of parsing empty stdout to NaN", () => {
    spawnSyncMock.mockReturnValue(
      fakeResult({ status: 1, stderr: "Invalid data found when processing input" })
    )

    let caught: Error | null = null
    try {
      ffprobeDurationMs("/fake/video.mp4")
    } catch (err) {
      caught = err instanceof Error ? err : null
    }
    expect(caught).toBeInstanceOf(ProbeError)
    expect(caught?.message).not.toContain("NaN")
    expect(caught?.message).toContain("Invalid data found")
  })

  it("returns a real ms duration on success", () => {
    spawnSyncMock.mockReturnValue(fakeResult({ status: 0, stdout: "3.500000\n" }))
    expect(ffprobeDurationMs("/fake/video.mp4")).toBe(3500)
  })
})

describe("probeVolumeDb", () => {
  it("throws a clear ProbeError when spawnSync reports an error", () => {
    spawnSyncMock.mockReturnValue(fakeResult({ error: new Error("spawnSync ffmpeg ENOENT") }))

    expect(() => probeVolumeDb("/fake/video.mp4", 0, 300)).toThrow(ProbeError)
    expect(() => probeVolumeDb("/fake/video.mp4", 0, 300)).toThrow(/not available or failed to start/)
  })

  it("throws a clear ProbeError on non-zero exit", () => {
    spawnSyncMock.mockReturnValue(fakeResult({ status: 1, stderr: "No such filter: volumedetect" }))

    expect(() => probeVolumeDb("/fake/video.mp4", 0, 300)).toThrow(ProbeError)
    expect(() => probeVolumeDb("/fake/video.mp4", 0, 300)).toThrow(/No such filter/)
  })

  it("still falls back to -Infinity when ffmpeg succeeds but prints no mean/max line", () => {
    spawnSyncMock.mockReturnValue(fakeResult({ status: 0, stderr: "some unrelated ffmpeg log" }))
    const { meanDb, maxDb } = probeVolumeDb("/fake/video.mp4", 0, 300)
    expect(meanDb).toBe(Number.NEGATIVE_INFINITY)
    expect(maxDb).toBe(Number.NEGATIVE_INFINITY)
  })
})

describe("computeMasterTotalMs", () => {
  it("returns null for an empty measured timeline instead of -Infinity", () => {
    expect(computeMasterTotalMs([])).toBeNull()
  })

  it("returns the max endMs across measured items", () => {
    const measured: MeasuredTimeline = [
      { id: "a", kind: "scene", startMs: 0, endMs: 1000 },
      { id: "b", kind: "capture", startMs: 1000, endMs: 4000 },
    ]
    expect(computeMasterTotalMs(measured)).toBe(4000)
  })
})
