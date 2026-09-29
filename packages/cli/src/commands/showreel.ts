/**
 * `canvakit showreel <config>` — validate a showreel.config.json(c) and
 * print the *planned* timeline; with `--render`, run the full pipeline.
 *
 * This parses the config (JSONC comments stripped), runs it through
 * @canvakit/showreel's `validateConfig`, and lists the ordered timeline so
 * you can eyeball the montage + narration anchoring. `--render` (default
 * off — full pipeline needs Chrome/ffmpeg/ElevenLabs) additionally runs
 * `renderShowreel` and prints the produced artifact paths. Exits non-zero
 * on any validation or render error so it plugs into CI.
 */

import { spawnSync } from "node:child_process"
import { promises as fs } from "node:fs"
import * as path from "node:path"
import { performance } from "node:perf_hooks"
import chalk from "chalk"
import type { AssembleInput } from "@canvakit/showreel"
import {
  validateConfig,
  ShowreelConfigError,
  runShowreelWith,
  runCapture,
  synthesizeAudio,
  assemble,
  renderScenesWith,
  resolveVisualRenderer,
  cachingVisualRenderer,
  measureClip,
} from "@canvakit/showreel"
import { agenticVisualRenderer } from "@canvakit/showreel-agentic"

/** `--renderer` choices for the `showreel` command's `--render` pipeline. */
export type ShowreelRenderer = "html-still" | "agentic"

/**
 * Strip // line and /* *\/ block comments from JSONC, leaving strings
 * intact. Enough for hand-authored showreel configs.
 */
function stripJsonComments(raw: string): string {
  let out = ""
  let inString = false
  let inLine = false
  let inBlock = false
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    const next = raw[i + 1]
    if (inLine) {
      if (c === "\n") {
        inLine = false
        out += c
      }
      continue
    }
    if (inBlock) {
      if (c === "*" && next === "/") {
        inBlock = false
        i++
      }
      continue
    }
    if (inString) {
      out += c
      if (c === "\\") {
        out += next ?? ""
        i++
      } else if (c === '"') {
        inString = false
      }
      continue
    }
    if (c === '"') {
      inString = true
      out += c
      continue
    }
    if (c === "/" && next === "/") {
      inLine = true
      i++
      continue
    }
    if (c === "/" && next === "*") {
      inBlock = true
      i++
      continue
    }
    out += c
  }
  return out
}

export async function runShowreel(
  configPath: string,
  opts: {
    render?: boolean
    renderer?: ShowreelRenderer
    cache?: boolean
    cacheDir?: string
    /** agentic-only: adapter slug for the scene-authoring session (default claude-code). */
    adapter?: string
    /** agentic-only: adapter mode — e.g. claude-sdk gateway presets "moonshot"/"openrouter". */
    mode?: string
    /** agentic-only: model id (e.g. "moonshotai/kimi-k2" through the openrouter gateway). */
    model?: string
    /** agentic-only: reasoning effort passed to the scene-authoring session. */
    effort?: string
  } = {}
): Promise<number> {
  const abs = path.resolve(process.cwd(), configPath)
  // `clip` timeline items resolve `src` against this — the config file's own
  // directory, not process.cwd() (unlike a `brand` ref).
  const configDir = path.dirname(abs)

  let raw: string
  try {
    raw = await fs.readFile(abs, "utf-8")
  } catch (err) {
    console.error(
      chalk.red(`canvakit showreel: cannot read ${abs}:`),
      err instanceof Error ? err.message : err
    )
    return 1
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(stripJsonComments(raw))
  } catch (err) {
    console.error(
      chalk.red("canvakit showreel: config is not valid JSON(C):"),
      err instanceof Error ? err.message : err
    )
    return 1
  }

  let config
  try {
    config = validateConfig(parsed)
  } catch (err) {
    if (err instanceof ShowreelConfigError) {
      console.error(chalk.red(err.message))
    } else {
      console.error(
        chalk.red("canvakit showreel: validation failed:"),
        err instanceof Error ? err.message : err
      )
    }
    return 1
  }

  console.log(chalk.bold("target:"), config.target.url)
  if (typeof config.brand === "string") {
    console.log(chalk.bold("brand:"), `ref ${config.brand} (resolved via @canvakit/designkit at render time)`)
  } else {
    console.log(
      chalk.bold("brand:"),
      config.brand.preset ?? "(no preset)",
      Object.keys(config.brand.tokens).length
        ? `+ ${Object.keys(config.brand.tokens).length} token(s)`
        : ""
    )
  }
  console.log(chalk.bold("timeline:"), `${config.timeline.length} item(s)`)

  for (const [i, item] of config.timeline.entries()) {
    const idx = chalk.dim(String(i).padStart(2, " "))
    const kind =
      item.kind === "scene"
        ? chalk.magenta("scene  ")
        : item.kind === "capture"
          ? chalk.cyan("capture")
          : chalk.yellow("clip   ")
    const detail =
      item.kind === "scene"
        ? `template=${item.template}  ${item.duration}ms`
        : item.kind === "capture"
          ? `${item.steps.length} step(s)  fps=${item.record.fps}`
          : `src=${item.src}${
              item.trim
                ? `  trim=[${String(item.trim.startMs ?? 0)}, ${item.trim.endMs === undefined ? "end" : String(item.trim.endMs)}]`
                : ""
            }  fit=${item.fit}`
    const narration = item.narration
      ? chalk.dim(`  ♪ "${item.narration}"`)
      : ""
    console.log(`  ${idx}  ${kind}  ${chalk.bold(item.id)}  ${detail}${narration}`)
  }

  console.log(
    chalk.bold("voice:"),
    `${config.voice.provider} (${config.voice.model})`
  )
  console.log(chalk.bold("music:"), `"${config.music.prompt}"  duck=${config.music.duckDb}dB`)
  console.log(
    chalk.bold("output:"),
    `${config.output.dir}/${config.output.video} + ${config.output.deck}  seed=${config.output.seed}`
  )

  console.log(
    chalk.green(
      `\nok — config valid, ${config.timeline.length} timeline item(s) planned`
    )
  )

  if (!opts.render) {
    console.log(chalk.yellow("note"), "pass --render to run the full pipeline")
    return 0
  }

  const cacheEnabled = opts.cache ?? true
  console.log(
    chalk.bold("cache:"),
    cacheEnabled
      ? `on — ${opts.cacheDir ?? ".canvakit/scene-cache"} (--no-cache to disable)`
      : "off (--no-cache)"
  )

  if (opts.renderer !== "html-still") {
    console.log(
      chalk.bold("agent:"),
      `${opts.adapter ?? "claude-code"}${opts.mode ? `/${opts.mode}` : ""}` +
        ` model=${opts.model ?? "claude-sonnet-5"} effort=${opts.effort ?? "(adapter default)"}`
    )
  }

  try {
    if (opts.renderer === "html-still") {
      const artifacts = await runShowreelWith(
        {
          runCapture,
          synthesizeAudio,
          assemble,
          measureClip: (item, startOffsetMs) => measureClip(item, startOffsetMs, configDir),
          renderScenes: (items, brand, startOffsetMs) =>
            renderScenesWith(
              resolveVisualRenderer({
                cache: { enabled: cacheEnabled, dir: opts.cacheDir, salt: "html-still:v1" },
              }),
              items,
              brand,
              startOffsetMs
            ),
        },
        config
      )
      console.log(chalk.bold("\nvideoPath:"), artifacts.videoPath)
      console.log(chalk.bold("deckPath:"), artifacts.deckPath)
      return 0
    } else {
      const sceneTimings: SceneTiming[] = []
      let capturedInput: AssembleInput | null = null

      const artifacts = await runShowreelWith(
        {
          runCapture,
          synthesizeAudio,
          assemble: async input => {
            capturedInput = input
            return assemble(input)
          },
          measureClip: (item, startOffsetMs) => measureClip(item, startOffsetMs, configDir),
          renderScenes: async (items, brand, startOffsetMs) => {
            const item = items[0]
            const startedAtMs = performance.now()
            const result = await renderScenesWith(
              cachingVisualRenderer(
                agenticVisualRenderer({
                  maxRounds: 2,
                  ...(opts.adapter ? { adapter: opts.adapter } : {}),
                  ...(opts.mode ? { mode: opts.mode } : {}),
                  ...(opts.model ? { model: opts.model } : {}),
                  ...(opts.effort ? { effort: opts.effort } : {}),
                }),
                {
                  enabled: cacheEnabled,
                  dir: opts.cacheDir,
                  // Model/adapter/mode change the produced pixels, so they must
                  // salt the content-addressed cache key — otherwise a kimi
                  // render would be served from a sonnet render's cache entry.
                  salt: `agentic:maxRounds=2:${opts.adapter ?? "claude-code"}:${opts.mode ?? "-"}:${opts.model ?? "claude-sonnet-5"}:v1`,
                }
              ),
              items,
              brand,
              startOffsetMs
            )
            if (item) {
              sceneTimings.push({ id: item.id, startedAtMs, endedAtMs: performance.now() })
            }
            return result
          },
        },
        config
      )
      console.log(chalk.bold("\nvideoPath:"), artifacts.videoPath)
      console.log(chalk.bold("deckPath:"), artifacts.deckPath)
      reportSceneConcurrency(sceneTimings)
      if (capturedInput) reportSyncAndCapture(capturedInput, artifacts.videoPath)
      return 0
    }
  } catch (err) {
    console.error(
      chalk.red("canvakit showreel: render failed:"),
      err instanceof Error ? err.message : err
    )
    return 1
  }
}

/** One scene's `renderScenes` wall-clock window — proves fan-out overlap. */
interface SceneTiming {
  id: string
  startedAtMs: number
  endedAtMs: number
}

/** Print each scene's render window; overlapping windows prove concurrency. */
function reportSceneConcurrency(timings: SceneTiming[]): void {
  if (timings.length < 2) return
  console.log(chalk.bold("\nscene render timing (wall-clock, proves fan-out):"))
  for (const t of timings) {
    console.log(
      `  ${t.id}: +${t.startedAtMs.toFixed(0)}ms → +${t.endedAtMs.toFixed(0)}ms` +
        ` (${(t.endedAtMs - t.startedAtMs).toFixed(0)}ms)`
    )
  }
  for (let i = 0; i < timings.length; i++) {
    for (let j = i + 1; j < timings.length; j++) {
      const a = timings[i]
      const b = timings[j]
      if (!a || !b) continue
      const overlapMs = Math.min(a.endedAtMs, b.endedAtMs) - Math.max(a.startedAtMs, b.startedAtMs)
      console.log(
        `  overlap(${a.id}, ${b.id}): ${overlapMs.toFixed(0)}ms` +
          (overlapMs > 0 ? " — ran concurrently" : " — ran back-to-back")
      )
    }
  }
}

/** Raised by `ffprobeDurationMs`/`probeVolumeDb` when the underlying spawn fails or exits non-zero. */
export class ProbeError extends Error {}

/**
 * ffprobe a media file's container duration, in ms. Checks `spawnSync`'s
 * `error` and exit `status` before parsing stdout — a missing/failing
 * ffprobe binary otherwise surfaces as a silent `NaN` duration downstream.
 */
export function ffprobeDurationMs(path: string): number {
  const out = spawnSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    path,
  ], { encoding: "utf8" })
  if (out.error) {
    throw new ProbeError(`ffprobe not available or failed to start: ${out.error.message}`)
  }
  if (out.status !== 0) {
    throw new ProbeError(
      `ffprobe exited ${String(out.status)}: ${out.stderr.trim() || "(no stderr)"}`
    )
  }
  const seconds = Number.parseFloat(out.stdout.trim())
  if (!Number.isFinite(seconds)) {
    throw new ProbeError(`ffprobe produced unparsable duration output: "${out.stdout.trim()}"`)
  }
  return Math.round(seconds * 1000)
}

/**
 * ffmpeg `volumedetect` over a short window — mean/max dB, to tell speech
 * from silence. Same spawn-failure guard as `ffprobeDurationMs`; a missing
 * mean/max line in stderr (ffmpeg ran fine but reported nothing) still
 * falls back to `-Infinity`, which is a legitimate "silent" reading.
 */
export function probeVolumeDb(videoPath: string, startMs: number, windowMs: number): { meanDb: number; maxDb: number } {
  const out = spawnSync(
    "ffmpeg",
    [
      "-ss",
      (startMs / 1000).toFixed(3),
      "-t",
      (windowMs / 1000).toFixed(3),
      "-i",
      videoPath,
      "-af",
      "volumedetect",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" }
  )
  if (out.error) {
    throw new ProbeError(`ffmpeg not available or failed to start: ${out.error.message}`)
  }
  if (out.status !== 0) {
    throw new ProbeError(
      `ffmpeg exited ${String(out.status)}: ${out.stderr.trim().slice(-500) || "(no stderr)"}`
    )
  }
  const mean = /mean_volume:\s*(-?\d+(?:\.\d+)?) dB/.exec(out.stderr)
  const max = /max_volume:\s*(-?\d+(?:\.\d+)?) dB/.exec(out.stderr)
  return {
    meanDb: mean ? Number.parseFloat(mean[1] ?? "-Infinity") : Number.NEGATIVE_INFINITY,
    maxDb: max ? Number.parseFloat(max[1] ?? "-Infinity") : Number.NEGATIVE_INFINITY,
  }
}

/** `Math.max` of every measured item's `endMs`, guarding the empty-timeline case (would be `-Infinity`). */
export function computeMasterTotalMs(measured: AssembleInput["measured"]): number | null {
  if (measured.length === 0) return null
  return Math.max(...measured.map(item => item.endMs))
}

/**
 * Verify A/V sync and the capture slot from the exact `AssembleInput` the
 * pipeline built, plus a non-silence probe of the final muxed video at each
 * narration's measured startMs — proof that narration actually lands where
 * its scene plays, not just that the two numbers match on paper.
 */
function reportSyncAndCapture(input: AssembleInput, videoPath: string): void {
  const measuredById = new Map(input.measured.map(item => [item.id, item]))

  if (input.audio.narration.length > 0) {
    console.log(chalk.bold("\nsync table (measuredStartMs vs narrationPlacedAtMs):"))
    for (const clip of input.audio.narration) {
      const slot = measuredById.get(clip.id)
      const equal = slot?.startMs === clip.startMs
      console.log(
        `  id=${clip.id}  measuredStartMs=${String(slot?.startMs)}  ` +
          `narrationPlacedAtMs=${String(clip.startMs)}  equal=${String(equal)}`
      )
      try {
        const { meanDb, maxDb } = probeVolumeDb(videoPath, clip.startMs, 300)
        console.log(
          `    non-silence probe @${String(clip.startMs)}ms (300ms window): ` +
            `mean=${meanDb.toFixed(1)}dB max=${maxDb.toFixed(1)}dB ` +
            `${maxDb > -50 ? "(non-silent)" : "(SILENT — drift?)"}`
        )
      } catch (err) {
        console.log(
          `    non-silence probe @${String(clip.startMs)}ms: ` +
            chalk.yellow(err instanceof Error ? err.message : String(err))
        )
      }
    }
  }

  const captureSlots = input.measured.filter(item => item.kind === "capture")
  if (captureSlots.length > 0) {
    console.log(chalk.bold("\ncapture slot(s):"))
    for (const slot of captureSlots) {
      console.log(`  id=${slot.id}  [${String(slot.startMs)}, ${String(slot.endMs)}]`)
    }
  }

  console.log(chalk.bold("\nfinal duration check:"))
  const masterTotalMs = computeMasterTotalMs(input.measured)
  if (masterTotalMs === null) {
    console.log(chalk.yellow("  no measured items on the master timeline — nothing to check"))
    return
  }

  let videoDurationLabel: string
  try {
    videoDurationLabel = `${String(ffprobeDurationMs(videoPath))}ms`
  } catch (err) {
    videoDurationLabel = chalk.yellow(
      `unavailable — ${err instanceof Error ? err.message : String(err)}`
    )
  }
  console.log(
    `  master-timeline total=${String(masterTotalMs)}ms  final mp4 duration=${videoDurationLabel}`
  )
}
