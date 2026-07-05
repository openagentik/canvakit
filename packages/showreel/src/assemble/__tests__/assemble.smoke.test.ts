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

import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import type { MeasuredTimeline, Music, Output, TimelineItem } from "../../core/index.js"
import type { CaptureResult } from "../../browser/index.js"
import { findChrome } from "../../browser/index.js"
import type { SceneResult } from "../../scenes/index.js"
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
function generateColorClip(dir: string, name: string, color: string, durationMs: number): string {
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

/** A real ~durationMs sine-wave mp3 — stands in for a narration clip. */
function generateToneMp3(dir: string, name: string, durationMs: number): string {
  const outPath = join(dir, name)
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${String(durationMs / 1000)}`,
    "-q:a",
    "9",
    outPath,
  ])
  return outPath
}

/** A real silent mp3 bed of `durationMs` — stands in for the music bed. */
function generateSilentMp3(dir: string, name: string, durationMs: number): string {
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
  return execFileSync("ffprobe", ["-v", "error", ...args, path]).toString().trim()
}

const ffmpegAvailable = hasFfmpeg()
const chrome = findChrome()

describe.skipIf(!ffmpegAvailable)("assemble (smoke)", () => {
  it("mutes into a muxed video (v+a) and a real deck PDF", async () => {
    const fixturesDir = mkdtempSync(join(tmpdir(), "showreel-assemble-fixtures-"))
    const outDir = mkdtempSync(join(tmpdir(), "showreel-assemble-out-"))

    const sceneClip = generateColorClip(fixturesDir, "intro.mp4", "blue", 3000)
    // deliberately shorter than its 3000ms measured slot (3000ms–6000ms) —
    // exercises the pad-to-slot fix (frame-hold) in normalizeClip.
    const captureClip = generateColorClip(fixturesDir, "demo.mp4", "red", 2000)
    const narrationIntro = generateToneMp3(fixturesDir, "narr-intro.mp3", 500)
    const narrationDemo = generateToneMp3(fixturesDir, "narr-demo.mp3", 500)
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

    const music: Music = { prompt: "ambient pitch bed", duckDb: -14, fade: 2000 }

    const output: Output = {
      dir: outDir,
      video: "showreel.mp4",
      deck: "deck.pdf",
      res: "1080p",
      seed: 42,
    }

    const artifacts = await assemble({ measured, captures, scenes, audio, music, output, timeline })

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

    // ── deck: a real file; a genuine PDF when Chrome is resolvable ─────
    expect(existsSync(artifacts.deckPath)).toBe(true)
    const deckBytes = readFileSync(artifacts.deckPath)
    expect(deckBytes.length).toBeGreaterThan(0)
    if (chrome) {
      expect(deckBytes.subarray(0, 4).toString("latin1")).toBe("%PDF")
    }
  }, 60000)
})
