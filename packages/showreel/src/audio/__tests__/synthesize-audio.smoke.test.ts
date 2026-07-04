/**
 * Self-contained smoke test for the audio stage — no ElevenLabs key, no
 * network. Feeds `synthesizeAudioWith` fake `tts`/`makeMusic` deps built
 * from ffmpeg (a real sine-wave mp3, a real silent bed) and asserts that
 * narration placement derives from the MEASURED timeline (matched by id),
 * never a constant offset.
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import type {
  MeasuredTimeline,
  Music,
  TimelineItem,
  Voice,
} from "../../core/index.js"
import type { AudioDeps } from "../index.js"
import { synthesizeAudioWith } from "../index.js"

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

/** A real ~durationMs sine-wave mp3 — stands in for a TTS clip. */
function generateToneMp3(durationMs: number): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "showreel-audio-fixture-"))
  const outPath = join(dir, "tone.mp3")
  execFileSync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${String(durationMs / 1000)}`,
    "-q:a",
    "9",
    outPath,
  ])
  return readFileSync(outPath)
}

/** A real silent mp3 bed of durationMs — stands in for the music bed. */
function generateSilentMp3(durationMs: number): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "showreel-audio-fixture-"))
  const outPath = join(dir, "silence.mp3")
  execFileSync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=44100:cl=stereo",
    "-t",
    String(Math.max(durationMs, 1) / 1000),
    "-q:a",
    "9",
    outPath,
  ])
  return readFileSync(outPath)
}

function ffprobeDurationMs(path: string): number {
  const out = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    path,
  ]).toString()
  return Math.round(Number.parseFloat(out.trim()) * 1000)
}

const ffmpegAvailable = hasFfmpeg()

describe.skipIf(!ffmpegAvailable)("synthesizeAudioWith (smoke)", () => {
  it("places narration at the MEASURED startMs and sizes the music bed to the timeline total", async () => {
    const items: TimelineItem[] = [
      {
        kind: "scene",
        id: "intro",
        template: "title-card",
        data: {},
        duration: 3000,
        narration: "Welcome to the showreel.",
      },
      {
        kind: "capture",
        id: "demo",
        record: { fps: 30, maxDuration: 20000 },
        steps: [{ action: "navigate", path: "/" }],
        narration: "Here is the live demo.",
      },
    ]

    const measured: MeasuredTimeline = [
      { id: "intro", kind: "scene", startMs: 0, endMs: 3000 },
      { id: "demo", kind: "capture", startMs: 3000, endMs: 9000 },
    ]

    const voice: Voice = {
      provider: "elevenlabs",
      voiceId: "test-voice",
      model: "eleven_multilingual_v2",
    }
    const music: Music = { prompt: "ambient pitch bed", duckDb: -14, fade: 2000 }

    const deps: AudioDeps = {
      tts: () => Promise.resolve(generateToneMp3(500)),
      makeMusic: (_prompt, totalMs) => Promise.resolve(generateSilentMp3(totalMs)),
    }

    const result = await synthesizeAudioWith(deps, items, measured, voice, music)

    expect(result.narration).toHaveLength(2)

    const demoClip = result.narration.find(clip => clip.id === "demo")
    if (!demoClip) throw new Error('expected a narration clip for "demo"')
    // The core correctness point: startMs comes from the MEASURED timeline
    // (3000), not a constant/assumed offset.
    expect(demoClip.startMs).toBe(3000)

    const introClip = result.narration.find(clip => clip.id === "intro")
    if (!introClip) throw new Error('expected a narration clip for "intro"')
    expect(introClip.startMs).toBe(0)

    for (const clip of result.narration) {
      expect(existsSync(clip.path)).toBe(true)
      expect(statSync(clip.path).size).toBeGreaterThan(0)
      expect(clip.durationMs).toBeGreaterThan(0)
    }

    expect(existsSync(result.musicPath)).toBe(true)
    expect(statSync(result.musicPath).size).toBeGreaterThan(0)
    const musicDurationMs = ffprobeDurationMs(result.musicPath)
    expect(musicDurationMs).toBeGreaterThanOrEqual(9000 - 300)
    expect(musicDurationMs).toBeLessThanOrEqual(9000 + 300)
  }, 30000)
})
