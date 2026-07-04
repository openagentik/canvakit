/**
 * @canvakit/showreel — audio stage.
 *
 * Synthesizes narration (ElevenLabs TTS, one clip per timeline item that
 * declares `narration`) and generates ducked background music (ElevenLabs
 * Music API). Narration clips are placed by their item's *measured*
 * startMs — the adelay comes from the MeasuredTimeline, never a constant.
 */

import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type {
  MeasuredTimeline,
  TimelineItem,
  Voice,
  Music,
} from "../core/index.js"

export interface NarrationClip {
  /** timeline item id this clip is anchored to */
  id: string
  /** absolute path to the synthesized narration audio */
  path: string
  /** placement on the master timeline (== item.startMs), in ms */
  startMs: number
  /** measured clip duration, in ms */
  durationMs: number
}

export interface AudioResult {
  narration: NarrationClip[]
  /** absolute path to the generated music bed */
  musicPath: string
}

/**
 * Injectable synthesis backends — the public `synthesizeAudio` signature is
 * frozen at 4 args, so tests reach the real logic through
 * `synthesizeAudioWith` instead of adding a params object here.
 */
export interface AudioDeps {
  tts(text: string, voice: Voice): Promise<Buffer>
  makeMusic(prompt: string, totalMs: number): Promise<Buffer>
}

/**
 * Produce narration clips anchored to the measured timeline plus a music
 * bed sized to the timeline's total length. Takes its synthesis backends as
 * `deps` so tests can swap in fakes without touching the network.
 */
export async function synthesizeAudioWith(
  deps: AudioDeps,
  items: TimelineItem[],
  measured: MeasuredTimeline,
  voice: Voice,
  music: Music
): Promise<AudioResult> {
  const measuredById = new Map(measured.map(slot => [slot.id, slot]))
  const outDir = mkdtempSync(join(tmpdir(), "showreel-audio-"))

  const narration: NarrationClip[] = []
  for (const item of items) {
    if (!item.narration) continue
    const slot = measuredById.get(item.id)
    if (!slot) {
      console.warn(
        `synthesizeAudio: skipping narration for "${item.id}" — no measured timeline entry for that id.`
      )
      continue
    }

    const buffer = await deps.tts(item.narration, voice)
    const path = join(outDir, `narration-${item.id}.mp3`)
    writeFileSync(path, buffer)
    const durationMs = await ffprobeDurationMs(path)

    narration.push({ id: item.id, path, startMs: slot.startMs, durationMs })
  }

  // Timeline total — falls back to a tiny bed when there's nothing measured
  // yet (e.g. an empty/degenerate timeline) rather than a 0ms silent file.
  const totalMs =
    measured.length > 0 ? Math.max(...measured.map(slot => slot.endMs)) : 1000

  const musicBuffer = await deps.makeMusic(music.prompt, totalMs)
  const musicPath = join(outDir, "music-bed.mp3")
  writeFileSync(musicPath, musicBuffer)

  return { narration, musicPath }
}

/**
 * Produce narration clips anchored to the measured timeline plus a music
 * bed sized to the timeline's total length.
 */
export async function synthesizeAudio(
  items: TimelineItem[],
  measured: MeasuredTimeline,
  voice: Voice,
  music: Music
): Promise<AudioResult> {
  return synthesizeAudioWith(
    { tts: elevenLabsTts, makeMusic: elevenLabsMusic },
    items,
    measured,
    voice,
    music
  )
}

/** ElevenLabs REST TTS — POST text-to-speech/{voiceId}, returns mp3 bytes. */
async function elevenLabsTts(text: string, voice: Voice): Promise<Buffer> {
  const apiKey = process.env.ELEVENLABS_API_KEY
  if (!apiKey) {
    throw new Error(
      "synthesizeAudio: ELEVENLABS_API_KEY is not set — cannot call the ElevenLabs TTS API."
    )
  }

  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voice.voiceId}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "content-type": "application/json",
        accept: "audio/mpeg",
      },
      body: JSON.stringify({ text, model_id: voice.model }),
    }
  )
  if (!response.ok) {
    const body = await response.text().catch(() => "")
    throw new Error(
      `synthesizeAudio: ElevenLabs TTS request failed (${String(response.status)}): ${body.slice(0, 500)}`
    )
  }
  return Buffer.from(await response.arrayBuffer())
}

/**
 * ElevenLabs Music API, sized to `totalMs`. Falls back to an ffmpeg silent
 * bed of the same length when the API key is missing or the call fails —
 * `duckDb`/`fade` are the assembly stage's concern, this only needs the
 * right-length bed.
 */
async function elevenLabsMusic(
  prompt: string,
  totalMs: number
): Promise<Buffer> {
  const apiKey = process.env.ELEVENLABS_API_KEY
  if (apiKey) {
    try {
      const response = await fetch("https://api.elevenlabs.io/v1/music", {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "content-type": "application/json",
          accept: "audio/mpeg",
        },
        body: JSON.stringify({ prompt, music_length_ms: totalMs }),
      })
      if (response.ok) return Buffer.from(await response.arrayBuffer())
      console.warn(
        `synthesizeAudio: ElevenLabs Music API failed (${String(response.status)}) — falling back to a silent bed.`
      )
    } catch (err) {
      console.warn(
        `synthesizeAudio: ElevenLabs Music API request errored (${err instanceof Error ? err.message : String(err)}) — falling back to a silent bed.`
      )
    }
  }
  return silentBed(totalMs)
}

/** Generate a silent mp3 bed of `totalMs` via ffmpeg's `anullsrc` source. */
function silentBed(totalMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const outDir = mkdtempSync(join(tmpdir(), "showreel-audio-bed-"))
    const outPath = join(outDir, "silence.mp3")
    const seconds = Math.max(totalMs, 1) / 1000
    const ff = spawn(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=stereo",
        "-t",
        String(seconds),
        "-q:a",
        "9",
        outPath,
      ],
      { stdio: ["ignore", "ignore", "pipe"] }
    )
    let stderr = ""
    ff.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    ff.on("error", reject)
    ff.on("close", code => {
      if (code === 0) resolve(readFileSync(outPath))
      else
        reject(
          new Error(`silentBed: ffmpeg exited ${String(code)}: ${stderr.slice(-500)}`)
        )
    })
  })
}

/** Measure a media file's real duration in ms via ffprobe. */
function ffprobeDurationMs(path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const ff = spawn(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        path,
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    )
    let stdout = ""
    let stderr = ""
    ff.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    ff.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    ff.on("error", reject)
    ff.on("close", code => {
      if (code !== 0) {
        reject(
          new Error(
            `ffprobeDurationMs: ffprobe exited ${String(code)}: ${stderr.slice(-500)}`
          )
        )
        return
      }
      const seconds = Number.parseFloat(stdout.trim())
      if (!Number.isFinite(seconds)) {
        reject(
          new Error(
            `ffprobeDurationMs: could not parse duration from ffprobe output: "${stdout}"`
          )
        )
        return
      }
      resolve(Math.round(seconds * 1000))
    })
  })
}
