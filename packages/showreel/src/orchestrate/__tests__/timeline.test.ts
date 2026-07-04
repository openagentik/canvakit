/**
 * Pure unit tests for `buildMasterTimeline` — no fs/Chrome/ffmpeg. `measure`
 * is a fake that returns synthetic slots, so these assert the walk's
 * bookkeeping only: cursor placement, one-measure-call-per-contiguous-run,
 * and the invariant guards throwing loudly on a misbehaving `measure`.
 */

import { describe, expect, it, vi } from "vitest"

import type {
  CaptureItem,
  MeasuredTimelineItem,
  SceneItem,
  TimelineItem,
} from "../../core/index.js"
import { buildMasterTimeline } from "../timeline.js"
import type { MeasureCaptureSegment } from "../timeline.js"

function scene(id: string, duration: number): SceneItem {
  return { kind: "scene", id, template: "hero-split", data: {}, duration }
}

function capture(id: string): CaptureItem {
  return {
    kind: "capture",
    id,
    record: { fps: 30, maxDuration: 20000 },
    steps: [{ action: "navigate", path: "/" }],
  }
}

/** Measures a capture segment by giving each item a fixed `durationMs`. */
function fixedDurationMeasure(durationMs: number): MeasureCaptureSegment {
  return (items, startOffsetMs) => {
    let cursor = startOffsetMs
    const slots: MeasuredTimelineItem[] = items.map(item => {
      const startMs = cursor
      const endMs = startMs + durationMs
      cursor = endMs
      return { id: item.id, kind: "capture" as const, startMs, endMs }
    })
    return Promise.resolve({ slots })
  }
}

describe("buildMasterTimeline", () => {
  it("interleaves scene(3000)/capture/scene(4000) into a gap-free master timeline", async () => {
    const timeline: TimelineItem[] = [
      scene("intro", 3000),
      capture("demo"),
      scene("outro", 4000),
    ]

    // fake measure: "demo" measures to exactly [startOffset, startOffset+4000]
    const measure: MeasureCaptureSegment = (items, startOffsetMs) =>
      Promise.resolve({
        slots: items.map(item => ({
          id: item.id,
          kind: "capture" as const,
          startMs: startOffsetMs,
          endMs: startOffsetMs + 4000,
        })),
      })

    const built = await buildMasterTimeline(timeline, measure)

    expect(built.measured).toEqual([
      { id: "intro", kind: "scene", startMs: 0, endMs: 3000 },
      { id: "demo", kind: "capture", startMs: 3000, endMs: 7000 },
      { id: "outro", kind: "scene", startMs: 7000, endMs: 11000 },
    ])
    expect(built.captureSegments).toEqual([{ ids: ["demo"], startOffsetMs: 3000 }])
    expect(built.sceneSlots.get("intro")).toEqual({
      id: "intro",
      kind: "scene",
      startMs: 0,
      endMs: 3000,
    })
    expect(built.sceneSlots.get("outro")).toEqual({
      id: "outro",
      kind: "scene",
      startMs: 7000,
      endMs: 11000,
    })
  })

  it("calls measure exactly once for two adjacent captures", async () => {
    const timeline: TimelineItem[] = [capture("a"), capture("b")]
    const measure = vi.fn(fixedDurationMeasure(1000))

    const built = await buildMasterTimeline(timeline, measure)

    expect(measure).toHaveBeenCalledTimes(1)
    expect(measure).toHaveBeenCalledWith([timeline[0], timeline[1]], 0)
    expect(built.captureSegments).toEqual([{ ids: ["a", "b"], startOffsetMs: 0 }])
    expect(built.measured).toEqual([
      { id: "a", kind: "capture", startMs: 0, endMs: 1000 },
      { id: "b", kind: "capture", startMs: 1000, endMs: 2000 },
    ])
  })

  it("is deterministic — identical input yields identical measured output", async () => {
    const timeline: TimelineItem[] = [
      scene("intro", 2000),
      capture("demo"),
      scene("outro", 1500),
    ]
    const measure = fixedDurationMeasure(5000)

    const first = await buildMasterTimeline(timeline, measure)
    const second = await buildMasterTimeline(timeline, measure)

    expect(second.measured).toEqual(first.measured)
    expect(second.captureSegments).toEqual(first.captureSegments)
  })

  it("throws when measure returns a different slot count than items", async () => {
    const timeline: TimelineItem[] = [capture("a"), capture("b")]
    const measure: MeasureCaptureSegment = () =>
      Promise.resolve({
        slots: [{ id: "a", kind: "capture", startMs: 0, endMs: 1000 }],
      })

    await expect(buildMasterTimeline(timeline, measure)).rejects.toThrow(
      /returned 1 slot\(s\)/
    )
  })

  it("throws when a slot's id doesn't match its item in order", async () => {
    const timeline: TimelineItem[] = [capture("a")]
    const measure: MeasureCaptureSegment = () =>
      Promise.resolve({
        slots: [{ id: "wrong-id", kind: "capture", startMs: 0, endMs: 1000 }],
      })

    await expect(buildMasterTimeline(timeline, measure)).rejects.toThrow(
      /slot order mismatch/
    )
  })

  it("throws when the first slot doesn't start at the segment's cursor offset", async () => {
    const timeline: TimelineItem[] = [scene("intro", 1000), capture("demo")]
    const measure: MeasureCaptureSegment = () =>
      Promise.resolve({
        slots: [{ id: "demo", kind: "capture", startMs: 0, endMs: 500 }],
      })

    await expect(buildMasterTimeline(timeline, measure)).rejects.toThrow(
      /must start at 1000ms/
    )
  })

  it("throws when a slot's endMs precedes its startMs", async () => {
    const timeline: TimelineItem[] = [capture("demo")]
    const measure: MeasureCaptureSegment = () =>
      Promise.resolve({
        slots: [{ id: "demo", kind: "capture", startMs: 0, endMs: -1 }],
      })

    await expect(buildMasterTimeline(timeline, measure)).rejects.toThrow(
      /endMs \(-1\) before startMs \(0\)/
    )
  })
})
