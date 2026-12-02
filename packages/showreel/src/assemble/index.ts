/**
 * @canvakit/showreel — assemble stage.
 *
 * The ffmpeg layer + PDF deck. Consumes the MeasuredTimeline plus the
 * clips/screenshots/audio from the earlier stages and produces the final
 * artifacts:
 *
 *   - fit each clip to its measured timeline slot (pad-by-frame-hold or
 *     trim), then concat all clips to a single CFR video (rescale to -r
 *     fps, -fps_mode cfr) so mux is trivial, total duration matches the
 *     master timeline, and audio never drifts. A `clip` timeline item's
 *     source is first cut down to its `ClipResult.trim` window (a
 *     frame-accurate re-encode — the source may be far longer than the
 *     window it lends the montage), THEN put through the exact same
 *     fit-to-slot path scene/capture clips use, honouring `fit`
 *     (`cover` crops to fill, `contain` letterboxes — scene/capture clips
 *     always use `contain`, since their source is already produced at the
 *     output aspect ratio).
 *   - place narration via adelay=startMs derived from the measured
 *     timeline, then amix; duck music under narration
 *   - deck PDF via @canvakit/export (headless-Chrome print-to-pdf)
 *
 * KNOWN LIMITATION (deliberately not solved here): a `CaptureResult` is one
 * continuous recording spanning several capture items (see
 * `browser/index.ts`), so its `screencastPath` is emitted once, the first
 * time any of its items appears in the measured timeline, and fit to the
 * *combined* span of all its items — precise per-item trimming of a shared
 * capture recording is the core orchestrator's job (a later link).
 */

import { spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { z } from "zod"

import { exportHtml, localChromeRenderer } from "@canvakit/export"

import type {
  MeasuredTimeline,
  MeasuredTimelineItem,
  Music,
  Output,
  TimelineItem,
} from "../core/index.js"
import type { CaptureResult } from "../browser/index.js"
import { findChrome } from "../browser/index.js"
import type { SceneResult } from "../scenes/index.js"
import type { ClipResult } from "../clips/index.js"
import type { AudioResult, NarrationClip } from "../audio/index.js"

export interface AssembleInput {
  measured: MeasuredTimeline
  captures: CaptureResult[]
  scenes: SceneResult[]
  clips: ClipResult[]
  audio: AudioResult
  music: Music
  output: Output
  /** the declared ShowreelConfig timeline — source of each scene's `data` (title/subtitle) and narration script text for the deck (measured/audio only carry timing). */
  timeline: TimelineItem[]
}

export interface ShowreelArtifacts {
  /** absolute path to the final muxed video */
  videoPath: string
  /** absolute path to the exported deck PDF */
  deckPath: string
}

/** Assembly always normalizes to this framerate — the whole point of CFR
 *  is uniformity, so this stays a constant rather than a per-run knob. */
const FPS = 30

interface Resolution {
  width: number
  height: number
}

function resolveResolution(res: string): Resolution {
  switch (res.trim().toLowerCase()) {
    case "720p":
      return { width: 1280, height: 720 }
    case "1080p":
      return { width: 1920, height: 1080 }
    case "1440p":
      return { width: 2560, height: 1440 }
    case "4k":
    case "2160p":
      return { width: 3840, height: 2160 }
    default:
      return { width: 1920, height: 1080 }
  }
}

/** Spawn ffmpeg/ffprobe, collecting stdout/stderr, rejecting on non-zero exit. */
function runFf(bin: "ffmpeg" | "ffprobe", args: string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    proc.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    proc.on("error", reject)
    proc.on("close", code => {
      if (code === 0) resolvePromise(stdout)
      else
        reject(
          new Error(`${bin} exited ${String(code)}: ${stderr.slice(-800)}`)
        )
    })
  })
}

/** Run ffmpeg and return its STDERR (where loudnorm/volumedetect print their reports). */
function runFfStderr(args: string[]): Promise<string> {
  return new Promise(resolvePromise => {
    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] })
    let stderr = ""
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    proc.on("error", () => resolvePromise(""))
    proc.on("close", () => resolvePromise(stderr))
  })
}

/** Parse JSON without throwing — returns the value, or null on malformed input. */
function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The subset of ffmpeg loudnorm's `print_format=json` first-pass stats the second pass needs. */
const loudnormMeasurementSchema = z.object({
  input_i: z.string(),
  input_tp: z.string(),
  input_lra: z.string(),
  input_thresh: z.string(),
  target_offset: z.string(),
})

/**
 * First pass of a two-pass EBU R128 loudnorm: measure a clip's loudness stats
 * so the second pass (in the main filter graph) can apply an EXACT, linear
 * gain to the target. Single-pass loudnorm is dynamic and imprecise
 * clip-to-clip — the very variance that makes narration drift louder toward
 * the end — so the accurate fix measures each clip first. Returns the ready
 * `loudnorm=...` second-pass filter string, or the single-pass form when a
 * clip is silent / unmeasurable (its stats come back non-finite).
 */
async function measuredLoudnormFilter(path: string): Promise<string> {
  const stderr = await runFfStderr([
    "-hide_banner",
    "-i",
    path,
    "-af",
    `${NARRATION_LOUDNORM}:print_format=json`,
    "-f",
    "null",
    "-",
  ])
  const match = /\{[^{}]*"input_i"[^{}]*\}/.exec(stderr)
  if (!match) return NARRATION_LOUDNORM
  const parsed = loudnormMeasurementSchema.safeParse(safeJsonParse(match[0]))
  if (!parsed.success) return NARRATION_LOUDNORM
  const stats = parsed.data
  const numbers = [
    stats.input_i,
    stats.input_tp,
    stats.input_lra,
    stats.input_thresh,
    stats.target_offset,
  ]
  if (numbers.some(v => !Number.isFinite(Number.parseFloat(v))))
    return NARRATION_LOUDNORM
  return (
    `${NARRATION_LOUDNORM}:measured_I=${stats.input_i}:measured_TP=${stats.input_tp}:` +
    `measured_LRA=${stats.input_lra}:measured_thresh=${stats.input_thresh}:` +
    `offset=${stats.target_offset}:linear=true`
  )
}

async function ffprobeDurationMs(path: string): Promise<number> {
  const out = await runFf("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    path,
  ])
  const seconds = Number.parseFloat(out.trim())
  if (!Number.isFinite(seconds)) {
    throw new Error(
      `ffprobeDurationMs: could not parse duration for "${path}": "${out}"`
    )
  }
  return Math.round(seconds * 1000)
}

/* ------------------------------------------------------------------ *
 * 1. resolve the ordered clip list from the measured timeline
 * ------------------------------------------------------------------ */

interface ClipEntry {
  path: string
  /** target playback duration, ms — the measured timeline slot this clip must fill */
  targetMs: number
  /** cover (crop-to-fill) or contain (letterbox) against the output resolution */
  fit: "cover" | "contain"
  /** a `clip` item's validated source window, ms — extracted before fitting; absent for scene/capture entries (already scoped to their own content) */
  trim?: { startMs: number; endMs: number }
}

function buildClipList(
  measured: MeasuredTimeline,
  captures: CaptureResult[],
  scenes: SceneResult[],
  clips: ClipResult[]
): ClipEntry[] {
  const sceneClipById = new Map<string, string>()
  for (const scene of scenes) {
    scene.timeline.forEach((item, i) => {
      const clip = scene.clipPaths[i]
      if (clip) sceneClipById.set(item.id, clip)
    })
  }

  const captureById = new Map<string, CaptureResult>()
  for (const capture of captures) {
    for (const item of capture.timeline) captureById.set(item.id, capture)
  }

  const clipById = new Map(clips.map(clip => [clip.id, clip]))

  const entries: ClipEntry[] = []
  const emittedCaptures = new Set<CaptureResult>()
  for (const item of measured) {
    if (item.kind === "scene") {
      const clip = sceneClipById.get(item.id)
      if (!clip) {
        throw new Error(
          `assemble: no scene clip found for measured item "${item.id}"`
        )
      }
      entries.push({ path: clip, targetMs: item.endMs - item.startMs, fit: "contain" })
      continue
    }

    if (item.kind === "clip") {
      const clip = clipById.get(item.id)
      if (!clip) {
        throw new Error(
          `assemble: no resolved clip found for measured item "${item.id}"`
        )
      }
      entries.push({
        path: clip.path,
        targetMs: item.endMs - item.startMs,
        fit: clip.fit,
        trim: clip.trim,
      })
      continue
    }

    const capture = captureById.get(item.id)
    if (!capture) {
      throw new Error(
        `assemble: no capture result found for measured item "${item.id}"`
      )
    }
    if (emittedCaptures.has(capture)) continue
    emittedCaptures.add(capture)

    // a capture's screencast can span several contiguous measured items —
    // the target is the full span across all of them (first startMs to
    // last endMs), not just this one item's slot.
    const captureItemIds = new Set(capture.timeline.map(i => i.id))
    const span = measured.filter(i => captureItemIds.has(i.id))
    const firstStartMs = Math.min(...span.map(i => i.startMs))
    const lastEndMs = Math.max(...span.map(i => i.endMs))
    entries.push({
      path: capture.screencastPath,
      targetMs: lastEndMs - firstStartMs,
      fit: "contain",
    })
  }
  return entries
}

/* ------------------------------------------------------------------ *
 * 2. CFR normalize + concat demuxer
 * ------------------------------------------------------------------ */

/** below this gap (ms) between actual and target duration, skip pad/trim entirely */
const DURATION_EPSILON_MS = 20

/**
 * Scale+crop-to-cover, or scale+letterbox-to-contain, against the output
 * resolution. `cover` (a `clip` item's default `fit`) fills the frame with
 * no bars, cropping any overflow; `contain` never crops, padding instead —
 * scene stills and capture screencasts always use `contain`, and since
 * they're already produced at the output resolution/aspect ratio this path
 * is normally a no-op for them.
 */
function buildFitFilter(res: Resolution, fit: "cover" | "contain"): string[] {
  if (fit === "cover") {
    return [
      `scale=${res.width}:${res.height}:force_original_aspect_ratio=increase`,
      `crop=${res.width}:${res.height}`,
      "setsar=1",
    ]
  }
  return [
    `scale=${res.width}:${res.height}:force_original_aspect_ratio=decrease`,
    `pad=${res.width}:${res.height}:(ow-iw)/2:(oh-ih)/2`,
    "setsar=1",
  ]
}

/**
 * Cut a `clip` item's `trim` window out of its (possibly much longer)
 * source, re-encoding for frame-accurate cuts (a stream-copy trim would
 * snap to the nearest keyframe, drifting A/V sync). Video-only — every clip
 * loses its audio further down `normalizeClip`'s pipeline (`-an`; see the
 * module header), so encoding the source's audio here would be wasted work.
 */
async function extractClipTrim(
  inputPath: string,
  trim: { startMs: number; endMs: number },
  workDir: string,
  index: number
): Promise<string> {
  const outPath = join(workDir, `clip-trim-${String(index)}.mp4`)
  await runFf("ffmpeg", [
    "-y",
    "-ss",
    String(trim.startMs / 1000),
    "-i",
    inputPath,
    "-t",
    String((trim.endMs - trim.startMs) / 1000),
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    outPath,
  ])
  return outPath
}

async function normalizeClip(
  inputPath: string,
  outPath: string,
  res: Resolution,
  targetMs: number,
  fit: "cover" | "contain"
): Promise<void> {
  const actualMs = await ffprobeDurationMs(inputPath)
  const deltaMs = targetMs - actualMs

  const vf = buildFitFilter(res, fit)
  const args: string[] = ["-y", "-i", inputPath]

  if (deltaMs > DURATION_EPSILON_MS) {
    // actual is shorter than its measured slot — hold the last frame to
    // fill the gap. A pragmatic floor (stretching real motion by freezing
    // the last frame); a richer fix (higher screencast frame cadence) is a
    // follow-up, not in scope here.
    const padSeconds = deltaMs / 1000
    vf.push(`tpad=stop_mode=clone:stop_duration=${String(padSeconds)}`)
  } else if (deltaMs < -DURATION_EPSILON_MS) {
    // actual is longer than its measured slot — trim to fit.
    args.push("-t", String(targetMs / 1000))
  }

  args.push(
    "-vf",
    vf.join(","),
    "-r",
    String(FPS),
    // -fps_mode replaced -vsync in ffmpeg 5.1; ffmpeg 9 removed -vsync.
    "-fps_mode",
    "cfr",
    "-pix_fmt",
    "yuv420p",
    "-an",
    outPath
  )
  await runFf("ffmpeg", args)
}

async function concatClips(
  clips: ClipEntry[],
  workDir: string,
  res: Resolution
): Promise<string> {
  const normalized: string[] = []
  for (const [i, clip] of clips.entries()) {
    const sourcePath = clip.trim
      ? await extractClipTrim(clip.path, clip.trim, workDir, i)
      : clip.path
    const outPath = join(workDir, `norm-${String(i)}.mp4`)
    await normalizeClip(sourcePath, outPath, res, clip.targetMs, clip.fit)
    normalized.push(outPath)
  }

  const listPath = join(workDir, "concat.txt")
  const listBody = normalized
    .map(p => `file '${p.replace(/'/g, "'\\''")}'`)
    .join("\n")
  writeFileSync(listPath, listBody, "utf8")

  const outPath = join(workDir, "video-silent.mp4")
  await runFf("ffmpeg", [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listPath,
    "-c",
    "copy",
    outPath,
  ])
  return outPath
}

/* ------------------------------------------------------------------ *
 * 3. audio — narration placed at measured startMs + ducked music
 * ------------------------------------------------------------------ */

/**
 * EBU R128 loudness normalization applied to each narration clip so levels are
 * consistent across the whole VO track (≈ -16 LUFS integrated, -1.5 dBTP true
 * peak, 11 LU range) — the fix for TTS clips drifting louder toward the end.
 */
const NARRATION_LOUDNORM = "loudnorm=I=-16:TP=-1.5:LRA=11"

/**
 * Dynamic loudness normalization for the music bed — flattens its level over
 * time so a bed with a built-in crescendo/swell can't ramp the whole track
 * louder toward the end. `g=15` gives a moderate smoothing window.
 */
const MUSIC_DYNAUDNORM = "dynaudnorm=g=15"

async function buildAudioTrack(
  audio: AudioResult,
  music: Music,
  videoDurationMs: number,
  workDir: string
): Promise<string> {
  // The music bed is LOOPED (via `-stream_loop -1` on its input) and trimmed to
  // the video's true duration, so a bed shorter than the timeline (e.g. a
  // voice-first-length bed reused for a longer scene-first cut) never leaves
  // trailing dead air. The fade-out therefore lands at the END of the video,
  // not at the raw bed's length.
  const videoDurationSec = videoDurationMs / 1000
  const fadeSec = music.fade / 1000
  const fadeOutStartSec = Math.max(0, videoDurationSec - fadeSec)

  const musicIndex = audio.narration.length

  const filterParts: string[] = []
  const narrationLabels: string[] = []
  // Two-pass EBU R128 loudness normalization per narration clip BEFORE
  // placement: TTS clips vary in level clip-to-clip (the "gets louder toward
  // the end" artefact), so each clip is measured (measuredLoudnormFilter) then
  // brought to a common integrated loudness with an exact linear gain — the
  // whole VO track then sits at an even level. Applied before adelay so
  // loudnorm sees the clip's own content, not its timeline-offset silence. The
  // music duck stays relative, applied after (below).
  const narrationLoudnorm = await Promise.all(
    audio.narration.map(clip => measuredLoudnormFilter(clip.path))
  )
  audio.narration.forEach((clip, i) => {
    filterParts.push(
      `[${String(i)}:a]aformat=channel_layouts=stereo,aresample=44100,` +
        `${narrationLoudnorm[i] ?? NARRATION_LOUDNORM},` +
        `adelay=delays=${String(clip.startMs)}:all=1[n${String(i)}]`
    )
    narrationLabels.push(`[n${String(i)}]`)
  })

  // The looped music input (`-stream_loop -1`) is trimmed to the video length
  // and its timestamps reset, so it fills the WHOLE timeline (no tail silence)
  // regardless of the raw bed's length. dynaudnorm then flattens its level over
  // time before ducking, so a bed with a built-in crescendo/swell (or a loop
  // seam) can't drag the track louder toward the end. Fades + the relative duck
  // are applied after, on the now-even, full-length bed.
  filterParts.push(
    `[${String(musicIndex)}:a]aformat=channel_layouts=stereo,aresample=44100,` +
      `atrim=0:${String(videoDurationSec)},asetpts=N/SR/TB,` +
      `${MUSIC_DYNAUDNORM},` +
      `afade=t=in:st=0:d=${String(fadeSec)},` +
      `afade=t=out:st=${String(fadeOutStartSec)}:d=${String(fadeSec)},` +
      `volume=${String(music.duckDb)}dB[duck]`
  )

  let mixLabel: string
  if (narrationLabels.length > 0) {
    // normalize=0 (straight sum) — NOT normalize=1. amix's normalize divides by
    // the number of not-yet-EOF inputs, so with per-sequence clips of different
    // lengths the divisor SHRINKS as shorter clips end, ramping the narration
    // louder toward the end (the reported artefact). The clips don't overlap in
    // content (each placed at its own startMs), so summing keeps every clip at
    // its true, loudnorm'd level; `alimiter` guards the rare partial overlap
    // from clipping without touching the even, non-overlapping body.
    filterParts.push(
      `${narrationLabels.join("")}amix=inputs=${String(narrationLabels.length)}:` +
        `normalize=0:duration=longest:dropout_transition=0,` +
        `alimiter=level=false:limit=0.9[narr]`
    )
    filterParts.push(
      `[narr][duck]amix=inputs=2:normalize=0:duration=longest:dropout_transition=0[mix]`
    )
    mixLabel = "[mix]"
  } else {
    mixLabel = "[duck]"
  }

  filterParts.push(
    `${mixLabel}atrim=0:${String(videoDurationSec)},asetpts=PTS-STARTPTS,` +
      `apad=whole_dur=${String(videoDurationSec)}[final]`
  )

  // Narration clips play once; the music bed is `-stream_loop -1` so it repeats
  // to cover the whole timeline (trimmed to length in the filter above).
  const outPath = join(workDir, "audio-mix.m4a")
  const args: string[] = ["-y"]
  for (const clip of audio.narration) args.push("-i", clip.path)
  args.push("-stream_loop", "-1", "-i", audio.musicPath)
  args.push(
    "-filter_complex",
    filterParts.join(";"),
    "-map",
    "[final]",
    "-c:a",
    "aac",
    outPath
  )
  await runFf("ffmpeg", args)
  return outPath
}

async function muxFinal(
  videoPath: string,
  audioPath: string,
  outPath: string
): Promise<void> {
  await runFf("ffmpeg", [
    "-y",
    "-i",
    videoPath,
    "-i",
    audioPath,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-movflags",
    "+faststart",
    "-shortest",
    outPath,
  ])
}

/* ------------------------------------------------------------------ *
 * 4. deck PDF — a cover + one page per measured item
 * ------------------------------------------------------------------ */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function toDataUri(path: string): string {
  const bytes = readFileSync(path)
  return `data:image/png;base64,${bytes.toString("base64")}`
}

function renderDeckPage(
  item: MeasuredTimelineItem,
  sourceItem: TimelineItem | undefined,
  screenshotPath?: string,
  narration?: NarrationClip
): string {
  const durationMs = item.endMs - item.startMs
  const image = screenshotPath
    ? `<img class="deck-page__shot" src="${toDataUri(screenshotPath)}" />`
    : ""

  const title = sourceItem?.kind === "scene" ? sourceItem.data.title : undefined
  const subtitle =
    sourceItem?.kind === "scene" ? sourceItem.data.subtitle : undefined
  const heading =
    typeof title === "string" && title.length > 0 ? title : item.id
  const subtitleHtml =
    typeof subtitle === "string" && subtitle.length > 0
      ? `<p class="deck-page__subtitle">${escapeHtml(subtitle)}</p>`
      : ""

  const narrationText = sourceItem?.narration
  const narrationMeta = narration
    ? ` (${String(narration.durationMs)}ms audio clip)`
    : ""
  const narrationHtml =
    narrationText && narrationText.length > 0
      ? `<p class="deck-page__narration">&ldquo;${escapeHtml(narrationText)}&rdquo;${escapeHtml(narrationMeta)}</p>`
      : ""

  return `<section class="deck-page">
    <h2>${escapeHtml(heading)}</h2>
    ${subtitleHtml}
    <p class="deck-page__meta">${escapeHtml(item.kind)} — ${String(item.startMs)}ms–${String(item.endMs)}ms (${String(durationMs)}ms)</p>
    ${image}
    ${narrationHtml}
  </section>`
}

function renderDeckHtml(pages: string[]): string {
  // KNOWN LIMITATION: SceneResult doesn't carry the original scene `data`
  // (template fields), so a real title sourced from config data isn't
  // available here — fall back to a fixed cover title.
  const title = "Showreel"
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #16181d; }
      .deck-cover { height: 100vh; display: flex; align-items: center; justify-content: center; background: #0a0a0f; color: #ffffff; page-break-after: always; }
      .deck-cover h1 { font-size: 42pt; margin: 0; }
      .deck-page { padding: 24px; page-break-after: always; }
      .deck-page:last-child { page-break-after: auto; }
      .deck-page h2 { margin: 0 0 8px; }
      .deck-page__subtitle { color: #33384a; margin: 0 0 12px; font-size: 14pt; }
      .deck-page__meta { color: #5b6170; margin: 0 0 16px; }
      .deck-page__shot { max-width: 100%; border: 1px solid #e2e4ee; border-radius: 8px; }
      .deck-page__narration { margin-top: 12px; font-style: italic; color: #333333; }
    </style>
  </head>
  <body>
    <section class="deck-cover"><h1>${escapeHtml(title)}</h1></section>
    ${pages.join("\n")}
  </body>
</html>`
}

/**
 * Build the deck's HTML — a cover plus one page per measured item, enriched
 * with each scene's `data` (title/subtitle) and its narration script text
 * (sourced from the declared `timeline`, since `measured`/`audio` only carry
 * timing). Pure and exported so tests can assert on the markup directly,
 * without needing Chrome to export a PDF.
 */
export function buildDeckHtml(
  measured: MeasuredTimeline,
  captures: CaptureResult[],
  audio: AudioResult,
  timeline: TimelineItem[]
): string {
  const captureById = new Map<string, CaptureResult>()
  for (const capture of captures) {
    for (const item of capture.timeline) captureById.set(item.id, capture)
  }
  const narrationById = new Map(audio.narration.map(clip => [clip.id, clip]))
  const timelineById = new Map(timeline.map(item => [item.id, item]))
  const screenshotCursor = new Map<CaptureResult, number>()

  const pages: string[] = []
  for (const item of measured) {
    const narration = narrationById.get(item.id)
    const sourceItem = timelineById.get(item.id)
    if (item.kind === "capture") {
      const capture = captureById.get(item.id)
      let screenshotPath: string | undefined
      if (capture) {
        const cursor = screenshotCursor.get(capture) ?? 0
        screenshotPath = capture.screenshots[cursor]
        if (screenshotPath) screenshotCursor.set(capture, cursor + 1)
      }
      pages.push(renderDeckPage(item, sourceItem, screenshotPath, narration))
    } else {
      pages.push(renderDeckPage(item, sourceItem, undefined, narration))
    }
  }

  return renderDeckHtml(pages)
}

async function buildDeck(
  measured: MeasuredTimeline,
  captures: CaptureResult[],
  audio: AudioResult,
  timeline: TimelineItem[],
  deckPath: string
): Promise<void> {
  const html = buildDeckHtml(measured, captures, audio, timeline)

  try {
    const chromePath = findChrome() ?? undefined
    const artifact = await exportHtml(html, {
      format: "pdf",
      name: "deck",
      renderer: localChromeRenderer(chromePath),
    })
    writeFileSync(deckPath, artifact.bytes)
  } catch (err) {
    // Chrome unresolvable (or the render otherwise failed) — never crash the
    // whole assemble over the deck; write a plain-text note in its place.
    const message = err instanceof Error ? err.message : String(err)
    writeFileSync(deckPath, `deck export failed: ${message}\n`, "utf8")
  }
}

/* ------------------------------------------------------------------ *
 * public API
 * ------------------------------------------------------------------ */

/**
 * Mux everything into the final video (CFR concat + ducked audio) and
 * export the deck PDF.
 */
export async function assemble(
  input: AssembleInput
): Promise<ShowreelArtifacts> {
  const { measured, captures, scenes, clips: clipResults, audio, music, output, timeline } = input

  const outDir = resolve(process.cwd(), output.dir)
  mkdirSync(outDir, { recursive: true })

  const workDir = mkdtempSync(join(tmpdir(), "showreel-assemble-"))
  const resolution = resolveResolution(output.res)

  const clipEntries = buildClipList(measured, captures, scenes, clipResults)
  if (clipEntries.length === 0) {
    throw new Error("assemble: measured timeline resolved to zero clips")
  }

  const silentVideoPath = await concatClips(clipEntries, workDir, resolution)
  const videoDurationMs = await ffprobeDurationMs(silentVideoPath)
  const audioMixPath = await buildAudioTrack(
    audio,
    music,
    videoDurationMs,
    workDir
  )

  const videoPath = join(outDir, output.video)
  await muxFinal(silentVideoPath, audioMixPath, videoPath)

  const deckPath = join(outDir, output.deck)
  await buildDeck(measured, captures, audio, timeline, deckPath)

  return { videoPath, deckPath }
}
