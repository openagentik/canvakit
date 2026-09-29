/**
 * @canvakit/showreel — orchestrator: timeline segmentation.
 *
 * `assemble.buildClipList` needs one screencast per CONTIGUOUS run of
 * `capture` items (a single `runCapture` call spans a shared live-app
 * session). This groups the declared `timeline` into maximal runs —
 * `scene` and `clip` items are always singletons, `capture` items are
 * merged with their immediate `capture` neighbors — while preserving
 * montage order. Pure, zero I/O: this is planning, not execution.
 */

import type { CaptureItem, ClipItem, SceneItem, TimelineItem } from "../core/index.js"

export type Segment =
  | { kind: "scene"; item: SceneItem; index: number }
  | { kind: "clip"; item: ClipItem; index: number }
  | { kind: "capture"; items: CaptureItem[]; indices: number[] }

export function segmentTimeline(timeline: TimelineItem[]): Segment[] {
  const segments: Segment[] = []
  let i = 0

  while (i < timeline.length) {
    const item = timeline[i]
    if (!item) break

    if (item.kind === "scene") {
      segments.push({ kind: "scene", item, index: i })
      i += 1
      continue
    }

    if (item.kind === "clip") {
      segments.push({ kind: "clip", item, index: i })
      i += 1
      continue
    }

    const items: CaptureItem[] = []
    const indices: number[] = []
    while (i < timeline.length) {
      const next = timeline[i]
      if (!next || next.kind !== "capture") break
      items.push(next)
      indices.push(i)
      i += 1
    }
    segments.push({ kind: "capture", items, indices })
  }

  return segments
}
