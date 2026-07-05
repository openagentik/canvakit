/**
 * @canvakit/showreel — assemble stage.
 *
 * The ffmpeg layer + PDF deck. Consumes the MeasuredTimeline plus the
 * clips/screenshots/audio from the earlier stages and produces the final
 * artifacts:
 *
 *   - fit each clip to its measured timeline slot (pad-by-frame-hold or
 *     trim), then concat all clips to a single CFR video (rescale to -r
 *     fps, -vsync cfr) so mux is trivial, total duration matches the
 *     master timeline, and audio never drifts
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
import type { AudioResult, NarrationClip } from "../audio/index.js"

export interface AssembleInput {
  measured: MeasuredTimeline
  captures: CaptureResult[]
  scenes: SceneResult[]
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
}

function buildClipList(
  measured: MeasuredTimeline,
  captures: CaptureResult[],
  scenes: SceneResult[]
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

  const clips: ClipEntry[] = []
  const emittedCaptures = new Set<CaptureResult>()
  for (const item of measured) {
    if (item.kind === "scene") {
      const clip = sceneClipById.get(item.id)
      if (!clip) {
        throw new Error(
          `assemble: no scene clip found for measured item "${item.id}"`
        )
      }
      clips.push({ path: clip, targetMs: item.endMs - item.startMs })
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
    clips.push({ path: capture.screencastPath, targetMs: lastEndMs - firstStartMs })
  }
  return clips
}

/* ------------------------------------------------------------------ *
 * 2. CFR normalize + concat demuxer
 * ------------------------------------------------------------------ */

/** below this gap (ms) between actual and target duration, skip pad/trim entirely */
const DURATION_EPSILON_MS = 20

async function normalizeClip(
  inputPath: string,
  outPath: string,
  res: Resolution,
  targetMs: number
): Promise<void> {
  const actualMs = await ffprobeDurationMs(inputPath)
  const deltaMs = targetMs - actualMs

  const vf = [
    `scale=${res.width}:${res.height}:force_original_aspect_ratio=decrease`,
    `pad=${res.width}:${res.height}:(ow-iw)/2:(oh-ih)/2`,
    "setsar=1",
  ]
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
    "-vsync",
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
    const outPath = join(workDir, `norm-${String(i)}.mp4`)
    await normalizeClip(clip.path, outPath, res, clip.targetMs)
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

async function buildAudioTrack(
  audio: AudioResult,
  music: Music,
  videoDurationMs: number,
  workDir: string
): Promise<string> {
  const musicDurationMs = await ffprobeDurationMs(audio.musicPath)
  const fadeSec = music.fade / 1000
  const fadeOutStartSec = Math.max(0, (musicDurationMs - music.fade) / 1000)

  const inputs = [...audio.narration.map(n => n.path), audio.musicPath]
  const musicIndex = audio.narration.length

  const filterParts: string[] = []
  const narrationLabels: string[] = []
  audio.narration.forEach((clip, i) => {
    filterParts.push(
      `[${String(i)}:a]aformat=channel_layouts=stereo,aresample=44100,` +
        `adelay=delays=${String(clip.startMs)}:all=1[n${String(i)}]`
    )
    narrationLabels.push(`[n${String(i)}]`)
  })

  filterParts.push(
    `[${String(musicIndex)}:a]aformat=channel_layouts=stereo,aresample=44100,` +
      `afade=t=in:st=0:d=${String(fadeSec)},` +
      `afade=t=out:st=${String(fadeOutStartSec)}:d=${String(fadeSec)},` +
      `volume=${String(music.duckDb)}dB[duck]`
  )

  let mixLabel: string
  if (narrationLabels.length > 0) {
    filterParts.push(
      `${narrationLabels.join("")}amix=inputs=${String(narrationLabels.length)}:` +
        `duration=longest:dropout_transition=0[narr]`
    )
    filterParts.push(
      `[narr][duck]amix=inputs=2:duration=longest:dropout_transition=0[mix]`
    )
    mixLabel = "[mix]"
  } else {
    mixLabel = "[duck]"
  }

  const videoDurationSec = videoDurationMs / 1000
  filterParts.push(
    `${mixLabel}atrim=0:${String(videoDurationSec)},asetpts=PTS-STARTPTS,` +
      `apad=whole_dur=${String(videoDurationSec)}[final]`
  )

  const outPath = join(workDir, "audio-mix.m4a")
  const args: string[] = ["-y"]
  for (const input of inputs) args.push("-i", input)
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
  const subtitle = sourceItem?.kind === "scene" ? sourceItem.data.subtitle : undefined
  const heading = typeof title === "string" && title.length > 0 ? title : item.id
  const subtitleHtml =
    typeof subtitle === "string" && subtitle.length > 0
      ? `<p class="deck-page__subtitle">${escapeHtml(subtitle)}</p>`
      : ""

  const narrationText = sourceItem?.narration
  const narrationMeta = narration ? ` (${String(narration.durationMs)}ms audio clip)` : ""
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
export async function assemble(input: AssembleInput): Promise<ShowreelArtifacts> {
  const { measured, captures, scenes, audio, music, output, timeline } = input

  const outDir = resolve(process.cwd(), output.dir)
  mkdirSync(outDir, { recursive: true })

  const workDir = mkdtempSync(join(tmpdir(), "showreel-assemble-"))
  const resolution = resolveResolution(output.res)

  const clips = buildClipList(measured, captures, scenes)
  if (clips.length === 0) {
    throw new Error("assemble: measured timeline resolved to zero clips")
  }

  const silentVideoPath = await concatClips(clips, workDir, resolution)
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
