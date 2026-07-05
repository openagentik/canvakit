/**
 * @canvakit/showreel — scenes stage.
 *
 * Walks the declared scene items, accumulating the deterministic timeline
 * from `startOffsetMs` using each item's declared `duration` (never a
 * measurement — a scene lasts exactly as long as it says), and renders each
 * one through an injected {@link VisualRenderer}. `renderScenes` is the
 * public entry point, wired to the shipped HTML/still default; mirrors the
 * `synthesizeAudioWith`/`synthesizeAudio` injection idiom in `../audio`.
 */

import type { Brand, MeasuredTimeline, MeasuredTimelineItem, SceneItem } from "../core/index.js"
import type { VisualRenderer } from "../renderer/index.js"
import { resolveVisualRenderer } from "../renderer/index.js"

export interface SceneResult {
  /** measured timing for the rendered scenes, in master-timeline ms */
  timeline: MeasuredTimeline
  /** absolute paths to the rendered scene clips (mp4), montage order */
  clipPaths: string[]
}

/**
 * Render each scene item through `renderer`, accumulating the deterministic
 * timeline from `startOffsetMs`. Durations are declared, never measured.
 */
export async function renderScenesWith(
  renderer: VisualRenderer,
  items: SceneItem[],
  brand: Brand,
  startOffsetMs: number
): Promise<SceneResult> {
  const timeline: MeasuredTimelineItem[] = []
  const clipPaths: string[] = []
  let cursorMs = startOffsetMs

  try {
    for (const item of items) {
      const { clipPath } = await renderer.renderScene(item, brand)
      clipPaths.push(clipPath)

      const startMs = cursorMs
      const endMs = startMs + item.duration
      timeline.push({ id: item.id, kind: "scene", startMs, endMs })
      cursorMs = endMs
    }
  } finally {
    await renderer.dispose?.()
  }

  return { timeline, clipPaths }
}

/**
 * Render + record each scene item via the shipped HTML/still
 * {@link VisualRenderer} (headless Chrome screenshot + ffmpeg encode).
 */
export function renderScenes(
  items: SceneItem[],
  brand: Brand,
  startOffsetMs: number
): Promise<SceneResult> {
  return renderScenesWith(resolveVisualRenderer(), items, brand, startOffsetMs)
}
