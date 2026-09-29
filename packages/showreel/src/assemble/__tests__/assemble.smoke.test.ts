/**
 * Self-contained smoke test for the assemble stage — no dependency on the
 * other stages actually running. Builds every input (clips, narration,
 * music bed, screenshot) synthetically via ffmpeg, then asserts the final
 * mux has both a video and an audio stream with a real duration, and the
 * deck export produced a genuine PDF (magic-byte check).
 *
 * The `demo` capture clip is deliberately generated SHORTER (2000ms) than
 * its measured slot (3000ms, `endMs - startMs`) — this exercises the
 * pad-to-slot fix in `normalizeClip`: without it, the final assembled
 * video would come out ~1000ms short of the master timeline total and
 * this test's duration assertion would fail.
 */

import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import type {
  MeasuredTimeline,
  Music,
  Output,
  TimelineItem,
} from "../../core/index.js"
import type { CaptureResult } from "../../browser/index.js"
import { findChrome } from "../../browser/index.js"
import type { SceneResult } from "../../scenes/index.js"
import type { ClipResult } from "../../clips/index.js"
import type { AudioResult } from "../../audio/index.js"
import { assemble } from "../index.js"

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

/** A tiny solid-color mp4 of `durationMs`, via ffmpeg's lavfi color source. */
function generateColorClip(
  dir: string,
  name: string,
  color: string,
  durationMs: number
): string {
  const outPath = join(dir, name)
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    `color=c=${color}:s=320x240:d=${String(durationMs / 1000)}`,
    outPath,
  ])
  return outPath
}

/**
 * A real ~durationMs sine-wave mp3 — stands in for a narration clip.
 * `gainDb` deliberately skews the clip's level so the two narration inputs
 * differ, exercising the per-clip loudnorm added to `buildAudioTrack`.
 */
function generateToneMp3(
  dir: string,
  name: string,
  durationMs: number,
  gainDb = 0
): string {
  const outPath = join(dir, name)
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${String(durationMs / 1000)}`,
    "-af",
    `volume=${String(gainDb)}dB`,
    "-q:a",
    "9",
    outPath,
  ])
  return outPath
}

/** A real silent mp3 bed of `durationMs` — stands in for the music bed. */
function generateSilentMp3(
  dir: string,
  name: string,
  durationMs: number
): string {
  const outPath = join(dir, name)
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=44100:cl=stereo",
    "-t",
    String(durationMs / 1000),
    "-q:a",
    "9",
    outPath,
  ])
  return outPath
}

/** A tiny real screenshot png, via ffmpeg's lavfi color source. */
function generateScreenshotPng(dir: string, name: string): string {
  const outPath = join(dir, name)
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=green:s=320x240",
    "-frames:v",
    "1",
    "-update",
    "1",
    outPath,
  ])
  return outPath
}

function ffprobe(path: string, args: string[]): string {
  return execFileSync("ffprobe", ["-v", "error", ...args, path])
    .toString()
    .trim()
}

/** A tiny real SQUARE mp4 (not the target aspect ratio) — lets `cover` vs `contain` be told apart by whether the corners stay filled or go black. */
function generateSquareClip(
  dir: string,
  name: string,
  color: string,
  durationMs: number
): string {
  const outPath = join(dir, name)
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    `color=c=${color}:s=240x240:d=${String(durationMs / 1000)}`,
    outPath,
  ])
  return outPath
}

/** The top-left pixel's RGB, read via a raw ffmpeg frame dump (a 2x2 crop — ffmpeg rejects a 1x1 one — reading just its first pixel) — no external image lib needed. */
function topLeftPixelRgb(videoPath: string, atSeconds: number): { r: number; g: number; b: number } {
  const out = spawnSync("ffmpeg", [
    "-y",
    "-ss",
    String(atSeconds),
    "-i",
    videoPath,
    "-vf",
    "crop=2:2:0:0",
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "-",
  ])
  const buf = out.stdout
  return { r: buf[0] ?? -1, g: buf[1] ?? -1, b: buf[2] ?? -1 }
}

const ffmpegAvailable = hasFfmpeg()
const chrome = findChrome()

describe.skipIf(!ffmpegAvailable)("assemble (smoke)", () => {
  it("mutes into a muxed video (v+a) and a real deck PDF", async () => {
    const fixturesDir = mkdtempSync(
      join(tmpdir(), "showreel-assemble-fixtures-")
    )
    const outDir = mkdtempSync(join(tmpdir(), "showreel-assemble-out-"))

    const sceneClip = generateColorClip(fixturesDir, "intro.mp4", "blue", 3000)
    // deliberately shorter than its 3000ms measured slot (3000ms–6000ms) —
    // exercises the pad-to-slot fix (frame-hold) in normalizeClip.
    const captureClip = generateColorClip(fixturesDir, "demo.mp4", "red", 2000)
    // Deliberately uneven levels — a loud intro clip and a quiet demo clip —
    // so the per-clip loudnorm in buildAudioTrack has real variance to remove.
    const narrationIntro = generateToneMp3(
      fixturesDir,
      "narr-intro.mp3",
      500,
      0
    )
    const narrationDemo = generateToneMp3(
      fixturesDir,
      "narr-demo.mp3",
      500,
      -18
    )
    const musicPath = generateSilentMp3(fixturesDir, "music.mp3", 6000)
    const screenshotPath = generateScreenshotPng(fixturesDir, "demo-shot.png")

    const measured: MeasuredTimeline = [
      { id: "intro", kind: "scene", startMs: 0, endMs: 3000 },
      { id: "demo", kind: "capture", startMs: 3000, endMs: 6000 },
    ]

    const timeline: TimelineItem[] = [
      {
        kind: "scene",
        id: "intro",
        template: "hero-split",
        data: { title: "Naia", subtitle: "Your relational AI companion" },
        duration: 3000,
        narration: "Meet Naia.",
      },
      {
        kind: "capture",
        id: "demo",
        record: { fps: 30, maxDuration: 20000 },
        steps: [{ action: "waitFor", selector: "body", timeout: 15000 }],
        narration: "Here she is, live.",
      },
    ]

    const scenes: SceneResult[] = [
      {
        timeline: [{ id: "intro", kind: "scene", startMs: 0, endMs: 3000 }],
        clipPaths: [sceneClip],
      },
    ]

    const captures: CaptureResult[] = [
      {
        timeline: [{ id: "demo", kind: "capture", startMs: 3000, endMs: 6000 }],
        screenshots: [screenshotPath],
        screencastPath: captureClip,
      },
    ]

    const audio: AudioResult = {
      narration: [
        { id: "intro", path: narrationIntro, startMs: 0, durationMs: 500 },
        { id: "demo", path: narrationDemo, startMs: 3000, durationMs: 500 },
      ],
      musicPath,
    }

    const music: Music = {
      prompt: "ambient pitch bed",
      duckDb: -14,
      fade: 2000,
    }

    const output: Output = {
      dir: outDir,
      video: "showreel.mp4",
      deck: "deck.pdf",
      res: "1080p",
      seed: 42,
    }

    const artifacts = await assemble({
      measured,
      captures,
      scenes,
      clips: [],
      audio,
      music,
      output,
      timeline,
    })

    // ── video: real v+a streams, duration around the 6s timeline ──────
    expect(existsSync(artifacts.videoPath)).toBe(true)
    expect(statSync(artifacts.videoPath).size).toBeGreaterThan(0)

    const codecTypes = ffprobe(artifacts.videoPath, [
      "-show_entries",
      "stream=codec_type",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
    ]).split("\n")
    expect(codecTypes).toContain("video")
    expect(codecTypes).toContain("audio")

    const durationMs =
      Number.parseFloat(
        ffprobe(artifacts.videoPath, [
          "-show_entries",
          "format=duration",
          "-of",
          "default=noprint_wrappers=1:nokey=1",
        ])
      ) * 1000
    // master timeline total (measured's max endMs) is 6000ms — the demo
    // clip's real duration (2000ms) is 1000ms short of its slot, so this
    // only holds if normalizeClip actually pads it to fill the slot.
    const TOLERANCE_MS = 300
    expect(durationMs).toBeGreaterThanOrEqual(6000 - TOLERANCE_MS)
    expect(durationMs).toBeLessThanOrEqual(6000 + TOLERANCE_MS)

    // ── loudness: per-clip loudnorm caps true peak, so the mixed track has
    //    headroom (no clipping) even though the intro clip was full-scale ──
    // volumedetect writes its report to stderr — capture it via spawnSync.
    const volumeReport = spawnSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-i",
        artifacts.videoPath,
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
      ],
      { encoding: "utf8" }
    ).stderr
    const maxMatch = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(volumeReport)
    expect(maxMatch).not.toBeNull()
    const maxVolumeDb = Number.parseFloat(maxMatch?.[1] ?? "1")
    // loudnorm's TP=-1.5 dBTP limiter + the amix leave clear headroom below 0.
    expect(maxVolumeDb).toBeLessThanOrEqual(0)

    // ── deck: a real file; a genuine PDF when Chrome is resolvable ─────
    expect(existsSync(artifacts.deckPath)).toBe(true)
    const deckBytes = readFileSync(artifacts.deckPath)
    expect(deckBytes.length).toBeGreaterThan(0)
    if (chrome) {
      expect(deckBytes.subarray(0, 4).toString("latin1")).toBe("%PDF")
    }
  }, 60000)

  it("loops a SHORT music bed to fill the whole timeline — no trailing dead air", async () => {
    const fixturesDir = mkdtempSync(
      join(tmpdir(), "showreel-assemble-loopmusic-")
    )
    const outDir = mkdtempSync(
      join(tmpdir(), "showreel-assemble-loopmusic-out-")
    )

    // A 6s timeline but only a 3s music bed (the scene-first bug shape: a bed
    // sized for a shorter cut, reused on a longer one). No narration, so the
    // tail is music-or-nothing — the loop-extend must fill it.
    const sceneClip = generateColorClip(fixturesDir, "scene.mp4", "blue", 6000)
    const musicPath = generateToneMp3(fixturesDir, "music.mp3", 3000, -6)

    const measured: MeasuredTimeline = [
      { id: "scene", kind: "scene", startMs: 0, endMs: 6000 },
    ]
    const timeline: TimelineItem[] = [
      {
        kind: "scene",
        id: "scene",
        template: "hero-split",
        data: { title: "T" },
        duration: 6000,
      },
    ]
    const scenes: SceneResult[] = [
      {
        timeline: [{ id: "scene", kind: "scene", startMs: 0, endMs: 6000 }],
        clipPaths: [sceneClip],
      },
    ]
    const audio: AudioResult = { narration: [], musicPath }
    const music: Music = { prompt: "bed", duckDb: -14, fade: 1000 }
    const output: Output = {
      dir: outDir,
      video: "loop.mp4",
      deck: "deck.pdf",
      res: "1080p",
      seed: 42,
    }

    const artifacts = await assemble({
      measured,
      captures: [],
      scenes,
      clips: [],
      audio,
      music,
      output,
      timeline,
    })

    // The final second (5s–6s) — beyond the raw 3s bed — must still carry the
    // looped music, NOT the -91 dB silence the un-looped bed left behind.
    const tailReport = spawnSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-ss",
        "5",
        "-i",
        artifacts.videoPath,
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
      ],
      { encoding: "utf8" }
    ).stderr
    const meanMatch = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(tailReport)
    expect(meanMatch).not.toBeNull()
    const tailMeanDb = Number.parseFloat(meanMatch?.[1] ?? "-100")
    // Looped, ducked music sits well above digital silence; without the loop
    // this last second would read around -91 dB.
    expect(tailMeanDb).toBeGreaterThan(-70)
  }, 60000)

  it("trims a `clip` item to its window and crops it to fill (fit: cover), through the real ffmpeg pipeline", async () => {
    const fixturesDir = mkdtempSync(join(tmpdir(), "showreel-assemble-clip-"))
    const outDir = mkdtempSync(join(tmpdir(), "showreel-assemble-clip-out-"))

    // A 5s SQUARE source; only its [1000ms, 3000ms) window is used.
    const sceneClip = generateColorClip(fixturesDir, "intro.mp4", "green", 1000)
    const sourceClip = generateSquareClip(fixturesDir, "source.mp4", "yellow", 5000)
    const musicPath = generateSilentMp3(fixturesDir, "music.mp3", 3000)

    const measured: MeasuredTimeline = [
      { id: "intro", kind: "scene", startMs: 0, endMs: 1000 },
      { id: "roll", kind: "clip", startMs: 1000, endMs: 3000 },
    ]
    const timeline: TimelineItem[] = [
      {
        kind: "scene",
        id: "intro",
        template: "hero-split",
        data: { title: "T" },
        duration: 1000,
      },
      { kind: "clip", id: "roll", src: "source.mp4", fit: "cover", trim: { startMs: 1000, endMs: 3000 } },
    ]
    const scenes: SceneResult[] = [
      {
        timeline: [{ id: "intro", kind: "scene", startMs: 0, endMs: 1000 }],
        clipPaths: [sceneClip],
      },
    ]
    const clips: ClipResult[] = [
      { id: "roll", path: sourceClip, trim: { startMs: 1000, endMs: 3000 }, fit: "cover" },
    ]
    const audio: AudioResult = { narration: [], musicPath }
    const music: Music = { prompt: "bed", duckDb: -14, fade: 200 }
    const output: Output = {
      dir: outDir,
      video: "clip.mp4",
      deck: "deck.pdf",
      res: "720p",
      seed: 42,
    }

    const artifacts = await assemble({
      measured,
      captures: [],
      scenes,
      clips,
      audio,
      music,
      output,
      timeline,
    })

    // Total duration: 1000ms scene + 2000ms of the clip's TRIMMED window
    // (not the source's full 5000ms) = ~3000ms.
    const durationMs =
      Number.parseFloat(
        ffprobe(artifacts.videoPath, [
          "-show_entries",
          "format=duration",
          "-of",
          "default=noprint_wrappers=1:nokey=1",
        ])
      ) * 1000
    const TOLERANCE_MS = 300
    expect(durationMs).toBeGreaterThanOrEqual(3000 - TOLERANCE_MS)
    expect(durationMs).toBeLessThanOrEqual(3000 + TOLERANCE_MS)

    // Output is 720p regardless of the square source's aspect ratio.
    const dims = ffprobe(artifacts.videoPath, [
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
    ])
    expect(dims.trim()).toBe("1280,720")

    // `fit: cover` fills the whole 16:9 frame with the square source, cropping
    // overflow — the top-left corner (which `contain`'s pillarbox would leave
    // black) must still read the source's own yellow, not black padding.
    const corner = topLeftPixelRgb(artifacts.videoPath, 1.5)
    const isNearBlack = corner.r < 20 && corner.g < 20 && corner.b < 20
    expect(isNearBlack).toBe(false)
  }, 60000)
})
