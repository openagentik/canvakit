/**
 * @canvakit/showreel — orchestrator: master timeline builder.
 *
 * Scene durations are DECLARED; capture durations are MEASURED only after
 * running Chrome — so the master `MeasuredTimeline` cannot be precomputed.
 * This walks `segmentTimeline`'s output left→right with a running
 * `cursorMs`, giving scenes their declared slice immediately and asking the
 * injected `measure` callback for a capture segment's real timing only once
 * the cursor reaches it. Pure aside from that one injected callback — no
 * direct fs/Chrome/ffmpeg I/O here.
 */

import type { MeasuredTimeline, MeasuredTimelineItem, TimelineItem } from "../core/index.js"
import { segmentTimeline } from "./segment.js"
import type { CaptureItem } from "../core/index.js"

/**
 * Measures one contiguous capture run, rooted at `startOffsetMs` on the
 * master timeline. Implementations run the real capture (Chrome + ffmpeg);
 * tests inject a synthetic fake — this file never calls the real one.
 */
export type MeasureCaptureSegment = (
  items: CaptureItem[],
  startOffsetMs: number
) => Promise<{ slots: MeasuredTimelineItem[] }>

export interface CaptureSegmentPlacement {
  /** timeline item ids covered by one `runCapture`/`measure` call, in order */
  ids: string[]
  /** master-timeline offset the segment was measured from */
  startOffsetMs: number
}

export interface BuiltTimeline {
  /** master timeline, montage order, gap-free */
  measured: MeasuredTimeline
  /** one entry per `measure` call (== one `runCapture` call downstream) */
  captureSegments: CaptureSegmentPlacement[]
  /** scene id → its slot on the master timeline */
  sceneSlots: Map<string, MeasuredTimelineItem>
}

export async function buildMasterTimeline(
  timeline: TimelineItem[],
  measure: MeasureCaptureSegment
): Promise<BuiltTimeline> {
  const segments = segmentTimeline(timeline)
  const measured: MeasuredTimelineItem[] = []
  const captureSegments: CaptureSegmentPlacement[] = []
  const sceneSlots = new Map<string, MeasuredTimelineItem>()

  let cursorMs = 0

  for (const segment of segments) {
    if (segment.kind === "scene") {
      const startMs = cursorMs
      const endMs = startMs + segment.item.duration
      const slot: MeasuredTimelineItem = {
        id: segment.item.id,
        kind: "scene",
        startMs,
        endMs,
      }
      measured.push(slot)
      sceneSlots.set(segment.item.id, slot)
      cursorMs = endMs
      continue
    }

    const startOffsetMs = cursorMs
    const { slots } = await measure(segment.items, startOffsetMs)

    if (slots.length !== segment.items.length) {
      throw new Error(
        `buildMasterTimeline: measure() returned ${String(slots.length)} slot(s) ` +
          `for a ${String(segment.items.length)}-item capture segment starting at ` +
          `${String(startOffsetMs)}ms`
      )
    }

    let lastEndMs = startOffsetMs
    segment.items.forEach((item, i) => {
      const slot = slots[i]
      if (!slot) {
        throw new Error(
          `buildMasterTimeline: measure() returned no slot at index ${String(i)} ` +
            `for capture segment starting at ${String(startOffsetMs)}ms`
        )
      }
      if (slot.id !== item.id) {
        throw new Error(
          `buildMasterTimeline: measure() slot order mismatch at index ${String(i)} ` +
            `— expected id "${item.id}", got "${slot.id}"`
        )
      }
      if (i === 0 && slot.startMs !== startOffsetMs) {
        throw new Error(
          `buildMasterTimeline: capture segment must start at ${String(startOffsetMs)}ms, ` +
            `first slot "${slot.id}" started at ${String(slot.startMs)}ms`
        )
      }
      if (slot.endMs < slot.startMs) {
        throw new Error(
          `buildMasterTimeline: capture slot "${slot.id}" has endMs (${String(slot.endMs)}) ` +
            `before startMs (${String(slot.startMs)})`
        )
      }
      measured.push(slot)
      lastEndMs = slot.endMs
    })

    captureSegments.push({
      ids: segment.items.map(item => item.id),
      startOffsetMs,
    })
    cursorMs = lastEndMs
  }

  return { measured, captureSegments, sceneSlots }
}
