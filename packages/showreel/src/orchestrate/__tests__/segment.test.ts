/**
 * Pure unit tests for `segmentTimeline` — no fs/Chrome/ffmpeg, no async.
 * Asserts scenes and clips are always singleton segments, adjacent captures
 * merge into one segment, and montage order (including original indices)
 * survives the grouping.
 */

import { describe, expect, it } from "vitest"

import type { CaptureItem, ClipItem, SceneItem, TimelineItem } from "../../core/index.js"
import { segmentTimeline } from "../segment.js"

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

function clip(id: string, src = `${id}.mp4`): ClipItem {
  return { kind: "clip", id, src, fit: "cover" }
}

describe("segmentTimeline", () => {
  it("treats every scene as its own singleton segment", () => {
    const timeline: TimelineItem[] = [scene("intro", 3000), scene("outro", 4000)]

    const segments = segmentTimeline(timeline)

    expect(segments).toHaveLength(2)
    expect(segments[0]).toEqual({ kind: "scene", item: timeline[0], index: 0 })
    expect(segments[1]).toEqual({ kind: "scene", item: timeline[1], index: 1 })
  })

  it("merges a maximal contiguous run of captures into one segment", () => {
    const a = capture("a")
    const b = capture("b")
    const c = capture("c")
    const timeline: TimelineItem[] = [a, b, c]

    const segments = segmentTimeline(timeline)

    expect(segments).toHaveLength(1)
    const only = segments[0]
    if (!only || only.kind !== "capture") {
      throw new Error("expected a single capture segment")
    }
    expect(only.items).toEqual([a, b, c])
    expect(only.indices).toEqual([0, 1, 2])
  })

  it("preserves montage order across interleaved scene/capture runs", () => {
    const intro = scene("intro", 3000)
    const demoA = capture("demoA")
    const demoB = capture("demoB")
    const outro = scene("outro", 4000)
    const timeline: TimelineItem[] = [intro, demoA, demoB, outro]

    const segments = segmentTimeline(timeline)

    expect(segments).toHaveLength(3)
    expect(segments[0]).toEqual({ kind: "scene", item: intro, index: 0 })

    const captureSegment = segments[1]
    if (!captureSegment || captureSegment.kind !== "capture") {
      throw new Error("expected the middle segment to be a capture run")
    }
    expect(captureSegment.items).toEqual([demoA, demoB])
    expect(captureSegment.indices).toEqual([1, 2])

    expect(segments[2]).toEqual({ kind: "scene", item: outro, index: 3 })
  })

  it("returns an empty array for an empty timeline", () => {
    expect(segmentTimeline([])).toEqual([])
  })

  it("treats every clip as its own singleton segment", () => {
    const timeline: TimelineItem[] = [clip("logo"), clip("outro")]

    const segments = segmentTimeline(timeline)

    expect(segments).toHaveLength(2)
    expect(segments[0]).toEqual({ kind: "clip", item: timeline[0], index: 0 })
    expect(segments[1]).toEqual({ kind: "clip", item: timeline[1], index: 1 })
  })

  it("splits a capture run in two when a clip sits between them", () => {
    const demoA = capture("demoA")
    const roll = clip("roll")
    const demoB = capture("demoB")
    const timeline: TimelineItem[] = [demoA, roll, demoB]

    const segments = segmentTimeline(timeline)

    expect(segments).toHaveLength(3)

    const first = segments[0]
    if (!first || first.kind !== "capture") {
      throw new Error("expected the first segment to be a capture run")
    }
    expect(first.items).toEqual([demoA])
    expect(first.indices).toEqual([0])

    expect(segments[1]).toEqual({ kind: "clip", item: roll, index: 1 })

    const last = segments[2]
    if (!last || last.kind !== "capture") {
      throw new Error("expected the last segment to be a capture run")
    }
    expect(last.items).toEqual([demoB])
    expect(last.indices).toEqual([2])
  })
})
