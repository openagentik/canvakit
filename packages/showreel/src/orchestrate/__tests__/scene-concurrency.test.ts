/**
 * Proves `runShowreelWith` fans scene renders out CONCURRENTLY up to
 * `deps.sceneConcurrency`, rather than one-at-a-time — no Chrome/daemon, a
 * fake `renderScenes` that blocks until released and tracks in-flight count.
 */

import { describe, expect, it, vi } from "vitest"

import type { AssembleInput, ShowreelArtifacts } from "../../assemble/index.js"
import type { SceneResult } from "../../scenes/index.js"
import type { Brand, SceneItem, ShowreelConfig } from "../../core/index.js"
import { runShowreelWith } from "../index.js"
import type { ShowreelDeps } from "../index.js"

function sceneItem(id: string, duration: number): SceneItem {
  return { kind: "scene", id, template: "hero-split", data: {}, duration }
}

const CONFIG: ShowreelConfig = {
  target: {
    url: "http://localhost:1234",
    viewport: { width: 1920, height: 1080, dpr: 2 },
    chromePath: "env:CHROME_PATH",
    readyFlag: "body[data-ready=true]",
  },
  brand: { tokens: {} },
  timeline: [
    sceneItem("s1", 1000),
    sceneItem("s2", 1000),
    sceneItem("s3", 1000),
    sceneItem("s4", 1000),
    sceneItem("s5", 1000),
  ],
  voice: { provider: "elevenlabs", voiceId: "voice-1", model: "eleven_multilingual_v2" },
  music: { prompt: "ambient pitch bed", duckDb: -14, fade: 2000 },
  output: { dir: "./out", video: "showreel.mp4", deck: "deck.pdf", res: "1080p", seed: 42 },
}

const CAP = 3

function nextTick(): Promise<void> {
  return new Promise(resolvePromise => setTimeout(resolvePromise, 0))
}

describe("runShowreelWith — scene concurrency", () => {
  it("renders scenes concurrently, never exceeding the cap", async () => {
    let inFlight = 0
    let maxInFlight = 0
    const releases: Array<() => void> = []

    const fakeRenderScenes = vi.fn(
      (items: SceneItem[], _brand: Brand, startOffsetMs: number): Promise<SceneResult> => {
        const scene = items[0]
        if (!scene || items.length !== 1) {
          throw new Error("fakeRenderScenes: expected exactly one scene per call")
        }
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        return new Promise(resolvePromise => {
          releases.push(() => {
            inFlight -= 1
            resolvePromise({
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
          })
        })
      }
    )

    const deps: ShowreelDeps = {
      runCapture: vi.fn(),
      renderScenes: fakeRenderScenes,
      synthesizeAudio: vi.fn(() =>
        Promise.resolve({ narration: [], musicPath: "/tmp/music.mp3" })
      ),
      assemble: vi.fn(
        (_input: AssembleInput): Promise<ShowreelArtifacts> =>
          Promise.resolve({ videoPath: "/tmp/showreel.mp4", deckPath: "/tmp/deck.pdf" })
      ),
      sceneConcurrency: CAP,
    }

    const runPromise = runShowreelWith(deps, CONFIG)

    // let every lane claim + start its first item
    await nextTick()
    expect(inFlight).toBe(CAP) // 5 scenes, cap 3 — exactly the cap in flight
    expect(maxInFlight).toBe(CAP)

    // drain one at a time; the pool must always backfill up to the cap
    // (never more) until the queue runs dry
    for (let i = 0; i < CONFIG.timeline.length; i++) {
      const release = releases.shift()
      if (!release) throw new Error(`expected a pending release at step ${String(i)}`)
      release()
      await nextTick()
      expect(inFlight).toBeLessThanOrEqual(CAP)
    }

    const artifacts = await runPromise

    expect(fakeRenderScenes).toHaveBeenCalledTimes(5)
    expect(maxInFlight).toBeGreaterThanOrEqual(2)
    expect(maxInFlight).toBeLessThanOrEqual(CAP)
    expect(artifacts).toEqual({ videoPath: "/tmp/showreel.mp4", deckPath: "/tmp/deck.pdf" })
  })
})
