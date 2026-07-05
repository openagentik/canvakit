/**
 * Wiring test for `runShowreelWith` — fake stage `deps`, no fs/Chrome/
 * ffmpeg/ElevenLabs. Asserts the orchestrator's contract with the 4 stages:
 * one `runCapture` call per contiguous capture segment at the right
 * `startOffsetMs`, one `renderScenes` call per scene at its master
 * `startMs`, `synthesizeAudio` receiving the master measured timeline, and
 * the final `AssembleInput` shaped correctly (capture/scene counts, montage
 * order).
 */

import { describe, expect, it, vi } from "vitest"

import type { CaptureResult } from "../../browser/index.js"
import type { AudioResult } from "../../audio/index.js"
import type { SceneResult } from "../../scenes/index.js"
import type { AssembleInput, ShowreelArtifacts } from "../../assemble/index.js"
import type {
  Brand,
  CaptureItem,
  MeasuredTimeline,
  Music,
  SceneItem,
  ShowreelConfig,
  Target,
  TimelineItem,
  Voice,
} from "../../core/index.js"
import { runShowreelWith } from "../index.js"
import type { ShowreelDeps } from "../index.js"

const CONFIG: ShowreelConfig = {
  target: {
    url: "http://localhost:1234",
    viewport: { width: 1920, height: 1080, dpr: 2 },
    chromePath: "env:CHROME_PATH",
    readyFlag: "body[data-ready=true]",
  },
  brand: { tokens: {} },
  timeline: [
    { kind: "scene", id: "intro", template: "hero-split", data: {}, duration: 3000 },
    {
      kind: "capture",
      id: "demoA",
      record: { fps: 30, maxDuration: 20000 },
      steps: [{ action: "navigate", path: "/" }],
    },
    {
      kind: "capture",
      id: "demoB",
      record: { fps: 30, maxDuration: 20000 },
      steps: [{ action: "navigate", path: "/b" }],
    },
    { kind: "scene", id: "outro", template: "cta-card", data: {}, duration: 2000 },
  ],
  voice: { provider: "elevenlabs", voiceId: "voice-1", model: "eleven_multilingual_v2" },
  music: { prompt: "ambient pitch bed", duckDb: -14, fade: 2000 },
  output: { dir: "./out", video: "showreel.mp4", deck: "deck.pdf", res: "1080p", seed: 42 },
}

const CAPTURE_DURATION_MS = 1000

describe("runShowreelWith", () => {
  it("wires runCapture/renderScenes/synthesizeAudio/assemble correctly for an interleaved timeline", async () => {
    const fakeRunCapture = vi.fn(
      (
        _target: Target,
        items: CaptureItem[],
        startOffsetMs: number
      ): Promise<CaptureResult> => {
        let cursor = startOffsetMs
        const timeline = items.map(item => {
          const startMs = cursor
          const endMs = startMs + CAPTURE_DURATION_MS
          cursor = endMs
          return { id: item.id, kind: "capture" as const, startMs, endMs }
        })
        return Promise.resolve({
          timeline,
          screenshots: [],
          screencastPath: `/tmp/${items.map(i => i.id).join("-")}.mp4`,
        })
      }
    )

    const fakeRenderScenes = vi.fn(
      (items: SceneItem[], _brand: Brand, startOffsetMs: number): Promise<SceneResult> => {
        const scene = items[0]
        if (!scene || items.length !== 1) {
          throw new Error("fakeRenderScenes: expected exactly one scene per call")
        }
        return Promise.resolve({
          timeline: [
            {
              id: scene.id,
              kind: "scene" as const,
              startMs: startOffsetMs,
              endMs: startOffsetMs + scene.duration,
            },
          ],
          clipPaths: [`/tmp/${scene.id}.mp4`],
        })
      }
    )

    const fakeSynthesizeAudio = vi.fn(
      (
        _items: TimelineItem[],
        _measured: MeasuredTimeline,
        _voice: Voice,
        _music: Music
      ): Promise<AudioResult> =>
        Promise.resolve({ narration: [], musicPath: "/tmp/music.mp3" })
    )

    const fakeAssemble = vi.fn(
      (_input: AssembleInput): Promise<ShowreelArtifacts> =>
        Promise.resolve({ videoPath: "/tmp/showreel.mp4", deckPath: "/tmp/deck.pdf" })
    )

    const deps: ShowreelDeps = {
      runCapture: fakeRunCapture,
      renderScenes: fakeRenderScenes,
      synthesizeAudio: fakeSynthesizeAudio,
      assemble: fakeAssemble,
    }

    const artifacts = await runShowreelWith(deps, CONFIG)

    expect(artifacts).toEqual({ videoPath: "/tmp/showreel.mp4", deckPath: "/tmp/deck.pdf" })

    // one runCapture call for the single contiguous capture segment (demoA+demoB)
    expect(fakeRunCapture).toHaveBeenCalledTimes(1)
    expect(fakeRunCapture.mock.calls[0]?.[2]).toBe(3000) // after intro's 3000ms

    // one renderScenes call per scene, each at its master startMs
    expect(fakeRenderScenes).toHaveBeenCalledTimes(2)
    expect(fakeRenderScenes.mock.calls[0]?.[2]).toBe(0) // intro
    expect(fakeRenderScenes.mock.calls[1]?.[2]).toBe(5000) // outro, after intro(3000)+2x1000ms captures

    const expectedMeasured = [
      { id: "intro", kind: "scene", startMs: 0, endMs: 3000 },
      { id: "demoA", kind: "capture", startMs: 3000, endMs: 4000 },
      { id: "demoB", kind: "capture", startMs: 4000, endMs: 5000 },
      { id: "outro", kind: "scene", startMs: 5000, endMs: 7000 },
    ]

    // synthesizeAudio received the master measured timeline, montage order
    expect(fakeSynthesizeAudio).toHaveBeenCalledTimes(1)
    expect(fakeSynthesizeAudio.mock.calls[0]?.[1]).toEqual(expectedMeasured)

    // assemble input shaped correctly
    expect(fakeAssemble).toHaveBeenCalledTimes(1)
    const input = fakeAssemble.mock.calls[0]?.[0]
    if (!input) throw new Error("expected assemble to have been called with an input")
    expect(input.measured).toEqual(expectedMeasured)
    expect(input.captures).toHaveLength(1)
    expect(input.scenes).toHaveLength(2)
    expect(input.output).toEqual(CONFIG.output)
    expect(input.music).toEqual(CONFIG.music)
    expect(input.timeline).toEqual(CONFIG.timeline)
  })
})
