/**
 * @canvakit/showreel — core orchestrator.
 *
 * Wires the 4 pipeline stages end-to-end from a single `ShowreelConfig`:
 * build the master timeline (measuring capture segments as the cursor
 * reaches them), render each scene at its measured slot, synthesize audio
 * anchored to the master timeline, then assemble the final artifacts.
 *
 * `runShowreelWith` takes its stage functions as injectable `deps` — mirrors
 * the `synthesizeAudioWith` pattern — so tests can wire fakes without
 * touching Chrome/ffmpeg/ElevenLabs. `runShowreel` is the real thing.
 */

import { assemble } from "../assemble/index.js"
import type { AssembleInput, ShowreelArtifacts } from "../assemble/index.js"
import type { CaptureResult } from "../browser/index.js"
import { runCapture } from "../browser/index.js"
import { synthesizeAudio } from "../audio/index.js"
import type { SceneResult } from "../scenes/index.js"
import { renderScenes } from "../scenes/index.js"
import type { ShowreelConfig } from "../core/index.js"
import { validateConfig } from "../core/index.js"
import { buildMasterTimeline } from "./timeline.js"
import type { MeasureCaptureSegment } from "./timeline.js"

export type { Segment } from "./segment.js"
export { segmentTimeline } from "./segment.js"
export type { BuiltTimeline, CaptureSegmentPlacement, MeasureCaptureSegment } from "./timeline.js"
export { buildMasterTimeline } from "./timeline.js"

/** Injectable stage backends — real ones in `runShowreel`, fakes in tests. */
export interface ShowreelDeps {
  runCapture: typeof runCapture
  renderScenes: typeof renderScenes
  synthesizeAudio: typeof synthesizeAudio
  assemble: typeof assemble
}

/**
 * Run the full showreel pipeline against injected stage `deps`. Builds the
 * master timeline via a sequential left→right walk (captures are measured,
 * one `runCapture` per contiguous run, never parallelized — they share one
 * live target-app session), renders each scene at its measured slot,
 * synthesizes audio anchored to the master timeline, then assembles.
 */
export async function runShowreelWith(
  deps: ShowreelDeps,
  config: ShowreelConfig
): Promise<ShowreelArtifacts> {
  const cfg = validateConfig(config)

  const captures: CaptureResult[] = []
  const measure: MeasureCaptureSegment = async (items, startOffsetMs) => {
    const result = await deps.runCapture(cfg.target, items, startOffsetMs)
    captures.push(result)
    return { slots: result.timeline }
  }

  const built = await buildMasterTimeline(cfg.timeline, measure)

  const scenes: SceneResult[] = []
  for (const item of cfg.timeline) {
    if (item.kind !== "scene") continue
    const slot = built.sceneSlots.get(item.id)
    if (!slot) {
      throw new Error(
        `runShowreel: no measured slot found for scene "${item.id}" — ` +
          "buildMasterTimeline should have placed every declared scene."
      )
    }
    const result = await deps.renderScenes([item], cfg.brand, slot.startMs)
    scenes.push(result)
  }

  const audio = await deps.synthesizeAudio(
    cfg.timeline,
    built.measured,
    cfg.voice,
    cfg.music
  )

  const input: AssembleInput = {
    measured: built.measured,
    captures,
    scenes,
    audio,
    music: cfg.music,
    output: cfg.output,
  }
  return deps.assemble(input)
}

/** Run the full showreel pipeline for real — Chrome capture/scenes, ElevenLabs audio, ffmpeg assembly. */
export function runShowreel(config: ShowreelConfig): Promise<ShowreelArtifacts> {
  return runShowreelWith({ runCapture, renderScenes, synthesizeAudio, assemble }, config)
}
