/**
 * @canvakit/showreel — clips stage.
 *
 * A `clip` timeline item borrows an existing video file. Unlike a `scene`
 * (declared duration) or a `capture` (measured live, in-process), a clip's
 * real length is a fact about a file on disk — so this is the one place
 * that calls ffprobe against a user-supplied source. The schema
 * deliberately carries no `duration` field for `clip` (see
 * `../core/schema.ts`); `trim` only narrows a window that must already fit
 * inside what ffprobe reports, never a declared guess.
 *
 * `src` resolves against the *config file's* directory (not
 * `process.cwd()`, unlike a `brand` ref) — a clip asset travels with its
 * config. Every failure mode here throws, naming the item id and the
 * resolved path: a missing file, an unreadable one, or a `trim` outside the
 * measured duration must stop the run, never silently produce a
 * zero-length slot.
 */

import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { isAbsolute, resolve as resolvePath } from "node:path"

import type { ClipItem, MeasuredTimelineItem } from "../core/index.js"

/** Everything the assemble stage needs to place a clip's real frames into the timeline. */
export interface ClipResult {
  /** matches the source ClipItem's id */
  id: string
  /** resolved absolute path to the source video */
  path: string
  /** the measured, validated trim window within `path`, in ms */
  trim: { startMs: number; endMs: number }
  fit: "cover" | "contain"
}

export interface ResolvedClip {
  /** this clip's slot on the master timeline, rooted at the offset it was measured from */
  slot: MeasuredTimelineItem
  result: ClipResult
}

/**
 * Resolve a clip's declared `src` against the config file's directory.
 * Absolute paths pass through unchanged — the same convention `@canvakit/cli`
 * uses for other config-relative fields.
 */
export function resolveClipSrc(src: string, configDir: string): string {
  return isAbsolute(src) ? src : resolvePath(configDir, src)
}

/**
 * Given a clip item and its REAL measured duration, compute the validated
 * trim window. Pure — no I/O — so the arithmetic and failure messages are
 * unit-testable without a real ffprobe call; `measureClip` below is the only
 * caller that supplies a real `durationMs`.
 *
 * Both bounds default to the full measured span; an explicit bound outside
 * `[0, durationMs]` (or an inverted/empty window) throws immediately, naming
 * the item id and the resolved path — never clamped, never a silent skip.
 */
export function computeTrimWindow(
  item: ClipItem,
  durationMs: number,
  resolvedPath: string
): { startMs: number; endMs: number } {
  const startMs = item.trim?.startMs ?? 0
  const endMs = item.trim?.endMs ?? durationMs

  if (startMs < 0 || startMs >= durationMs) {
    throw new Error(
      `clip "${item.id}": trim.startMs (${String(startMs)}) is outside its measured ` +
        `duration (${String(durationMs)}ms) at "${resolvedPath}"`
    )
  }
  if (endMs <= startMs || endMs > durationMs) {
    throw new Error(
      `clip "${item.id}": trim.endMs (${String(endMs)}) is outside its measured duration ` +
        `(${String(durationMs)}ms), or not after trim.startMs (${String(startMs)}), at "${resolvedPath}"`
    )
  }

  return { startMs, endMs }
}

/** ffprobe a media file's container duration, in ms. Throws on a missing binary, a non-zero exit, or unparsable output. */
function ffprobeDurationMs(path: string): Promise<number> {
  return new Promise((resolveP, reject) => {
    const proc = spawn(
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
    proc.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    proc.on("error", reject)
    proc.on("close", code => {
      if (code !== 0) {
        reject(new Error(`ffprobe exited ${String(code)}: ${stderr.slice(-500)}`))
        return
      }
      const seconds = Number.parseFloat(stdout.trim())
      if (!Number.isFinite(seconds)) {
        reject(new Error(`could not parse ffprobe output: "${stdout.trim()}"`))
        return
      }
      resolveP(Math.round(seconds * 1000))
    })
  })
}

/**
 * Resolve, probe, and place one `clip` item on the master timeline, rooted
 * at `startOffsetMs`. This is the `MeasureClip` callback `buildMasterTimeline`
 * (`../orchestrate/timeline.js`) invokes for real; tests inject a synthetic
 * fake instead so they never shell out to ffprobe.
 */
export async function measureClip(
  item: ClipItem,
  startOffsetMs: number,
  configDir: string
): Promise<ResolvedClip> {
  const path = resolveClipSrc(item.src, configDir)

  if (!existsSync(path)) {
    throw new Error(
      `clip "${item.id}": source not found at "${path}" (declared src "${item.src}")`
    )
  }

  let durationMs: number
  try {
    durationMs = await ffprobeDurationMs(path)
  } catch (err) {
    throw new Error(
      `clip "${item.id}": could not read/probe "${path}": ${
        err instanceof Error ? err.message : String(err)
      }`
    )
  }

  const trim = computeTrimWindow(item, durationMs, path)

  const slot: MeasuredTimelineItem = {
    id: item.id,
    kind: "clip",
    startMs: startOffsetMs,
    endMs: startOffsetMs + (trim.endMs - trim.startMs),
  }

  return { slot, result: { id: item.id, path, trim, fit: item.fit } }
}
