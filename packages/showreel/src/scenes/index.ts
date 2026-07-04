/**
 * @canvakit/showreel — scenes stage (STUB).
 *
 * Renders promo motion-graphics scenes: each `scene` item's designkit
 * template is rendered to HTML/CSS (brand tokens injected), then recorded
 * through the same headless-Chrome path as captures. A scene lasts its
 * declared `duration` — so its measured slice is deterministic.
 */

import type {
  MeasuredTimeline,
  SceneItem,
  Brand,
} from "../core/index.js"

export interface SceneResult {
  /** measured timing for the rendered scenes, in master-timeline ms */
  timeline: MeasuredTimeline
  /** absolute paths to the rendered scene clips (mp4), montage order */
  clipPaths: string[]
}

/**
 * Render + record each scene item using @canvakit/designkit for the
 * template and brand tokens. Durations come straight from `item.duration`.
 */
export async function renderScenes(
  _items: SceneItem[],
  _brand: Brand,
  _startOffsetMs: number
): Promise<SceneResult> {
  throw new Error("not implemented: @canvakit/showreel scenes.renderScenes")
}
