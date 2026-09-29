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
import type { ClipResult, ResolvedClip } from "../clips/index.js"
import { measureClip } from "../clips/index.js"
import type { Brand, ClipItem, SceneItem, ShowreelConfig } from "../core/index.js"
import { validateConfig } from "../core/index.js"
import { createLocalFs } from "../brand/node-fs.js"
import { resolveBrand, type ResolveBrandContext } from "../brand/resolve.js"
import { buildMasterTimeline } from "./timeline.js"
import type { BuiltTimeline, MeasureCaptureSegment, MeasureClip } from "./timeline.js"

export type { Segment } from "./segment.js"
export { segmentTimeline } from "./segment.js"
export type { BuiltTimeline, CaptureSegmentPlacement, MeasureCaptureSegment, MeasureClip } from "./timeline.js"
export { buildMasterTimeline } from "./timeline.js"

/** Scene clips are the expensive, independent stage — this many render at once. */
const DEFAULT_SCENE_CONCURRENCY = 3

/** Injectable stage backends — real ones in `runShowreel`, fakes in tests. */
export interface ShowreelDeps {
  runCapture: typeof runCapture
  renderScenes: typeof renderScenes
  synthesizeAudio: typeof synthesizeAudio
  assemble: typeof assemble
  /**
   * Resolves + ffprobes one `clip` item, already bound to the config's
   * directory (see `measureClip` in `../clips/index.js`, and how
   * `runShowreel` below and the CLI bind it). Optional — a config with no
   * `clip` items never needs one, matching every existing caller/test that
   * predates this kind; `buildMasterTimeline` throws a clear error if a
   * `clip` item shows up without one.
   */
  measureClip?: (item: ClipItem, startOffsetMs: number) => Promise<ResolvedClip>
  /**
   * Max scene renders in flight at once. Scene slots are declared upfront
   * (durations aren't measured), so independent scenes can render
   * concurrently instead of one-at-a-time. Default 3.
   */
  sceneConcurrency?: number
  /**
   * Filesystem used to resolve a string `brand` ref (`ws:`/`kit:` need
   * disk access; `dk:` presets don't touch it at all). Defaults to a
   * Node fs rooted at `process.cwd()` — override for tests or to root
   * workspace-relative refs elsewhere.
   */
  fs?: ResolveBrandContext["fs"]
}

/**
 * Run up to `concurrency` `worker` calls at once, preserving `items` order
 * both in the returned array and in the order `worker` is first invoked for
 * each item (each pool "lane" claims the next index in order, so with
 * `concurrency >= items.length` every worker starts synchronously in
 * declaration order — no p-limit dependency needed for this).
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0

  async function lane(): Promise<void> {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      const item = items[index] as T
      results[index] = await worker(item, index)
    }
  }

  const laneCount = Math.max(1, Math.min(concurrency, items.length))
  await Promise.all(Array.from({ length: laneCount }, () => lane()))
  return results
}

/** Render one scene at its measured master-timeline slot. */
async function renderSceneAt(
  deps: ShowreelDeps,
  built: BuiltTimeline,
  brand: Brand,
  item: SceneItem
): Promise<SceneResult> {
  const slot = built.sceneSlots.get(item.id)
  if (!slot) {
    throw new Error(
      `runShowreel: no measured slot found for scene "${item.id}" — ` +
        "buildMasterTimeline should have placed every declared scene."
    )
  }
  return deps.renderScenes([item], brand, slot.startMs)
}

/**
 * Run the full showreel pipeline against injected stage `deps`. Builds the
 * master timeline via a sequential left→right walk (captures are measured,
 * one `runCapture` per contiguous run, never parallelized — they share one
 * live target-app session), renders scenes at their measured slots
 * CONCURRENTLY (up to `deps.sceneConcurrency`, default 3 — scene durations
 * are declared, not measured, so every scene's slot is already known before
 * any of them render), synthesizes audio anchored to the master timeline,
 * then assembles.
 */
export async function runShowreelWith(
  deps: ShowreelDeps,
  config: ShowreelConfig
): Promise<ShowreelArtifacts> {
  const cfg = validateConfig(config)

  // Resolve the brand ONCE, up front — every stage below (scene renders,
  // eventually the agentic brief) consumes the resolved `Brand`, never the
  // raw `Brand | string` config field.
  const fs = deps.fs ?? createLocalFs(process.cwd())
  const brand = await resolveBrand(cfg.brand, { fs })

  const captures: CaptureResult[] = []
  const measure: MeasureCaptureSegment = async (items, startOffsetMs) => {
    const result = await deps.runCapture(cfg.target, items, startOffsetMs)
    captures.push(result)
    return { slots: result.timeline }
  }

  // Same side-effect-collection shape as `measure` above: the walk only
  // needs the slot back, but assemble needs the resolved path/trim/fit too,
  // so that half is stashed here as each clip is measured.
  const clips: ClipResult[] = []
  const measureClipDep = deps.measureClip
  const measureClipWalk: MeasureClip | undefined = measureClipDep
    ? async (item, startOffsetMs) => {
        const resolved = await measureClipDep(item, startOffsetMs)
        clips.push(resolved.result)
        return resolved.slot
      }
    : undefined

  const built = await buildMasterTimeline(cfg.timeline, measure, measureClipWalk)

  const sceneItems = cfg.timeline.filter(
    (item): item is SceneItem => item.kind === "scene"
  )
  const sceneConcurrency = deps.sceneConcurrency ?? DEFAULT_SCENE_CONCURRENCY
  const scenes = await mapWithConcurrency(sceneItems, sceneConcurrency, item =>
    renderSceneAt(deps, built, brand, item)
  )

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
    clips,
    audio,
    music: cfg.music,
    output: cfg.output,
    timeline: cfg.timeline,
  }
  return deps.assemble(input)
}

/** Run the full showreel pipeline for real — Chrome capture/scenes, ElevenLabs audio, ffmpeg assembly. */
export function runShowreel(
  config: ShowreelConfig,
  opts: { sceneConcurrency?: number; configDir?: string } = {}
): Promise<ShowreelArtifacts> {
  const configDir = opts.configDir ?? process.cwd()
  return runShowreelWith(
    {
      runCapture,
      renderScenes,
      synthesizeAudio,
      assemble,
      measureClip: (item, startOffsetMs) => measureClip(item, startOffsetMs, configDir),
      sceneConcurrency: opts.sceneConcurrency,
    },
    config
  )
}
