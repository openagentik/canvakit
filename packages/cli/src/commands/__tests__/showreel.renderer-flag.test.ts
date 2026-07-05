/**
 * `canvakit showreel --renderer <html-still|agentic>` — asserts the flag
 * selects which pipeline the `--render` path runs, without doing a real
 * render (no Chrome, no daemon, no credits): `@canvakit/showreel`'s
 * `runShowreelWith`/`runShowreel` and `@canvakit/showreel-agentic`'s
 * `agenticVisualRenderer` are all mocked.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Brand, SceneItem, SceneResult, ShowreelArtifacts, ShowreelDeps } from "@canvakit/showreel"

const runShowreelWithMock = vi.fn<(deps: ShowreelDeps, config: unknown) => Promise<ShowreelArtifacts>>(
  async () => ({ videoPath: "/fake/showreel-with.mp4", deckPath: "/fake/deck-with.pdf" })
)
const runShowreelDefaultMock = vi.fn<(config: unknown) => Promise<ShowreelArtifacts>>(async () => ({
  videoPath: "/fake/showreel-default.mp4",
  deckPath: "/fake/deck-default.pdf",
}))

vi.mock("@canvakit/showreel", async importOriginal => {
  const actual = await importOriginal<typeof import("@canvakit/showreel")>()
  return {
    ...actual,
    runShowreel: runShowreelDefaultMock,
    runShowreelWith: runShowreelWithMock,
  }
})

const fakeClip = { clipPath: "/fake/scene.mp4", durationMs: 1000 }
const fakeRenderScene = vi.fn(async () => fakeClip)
const agenticVisualRendererMock = vi.fn(() => ({ renderScene: fakeRenderScene }))

vi.mock("@canvakit/showreel-agentic", () => ({
  agenticVisualRenderer: agenticVisualRendererMock,
}))

const { runShowreel } = await import("../showreel.js")

const VALID_CONFIG = {
  target: { url: "http://localhost:5173" },
  brand: { tokens: { accent: "#5B8CFF" } },
  timeline: [
    {
      kind: "scene",
      id: "intro",
      template: "hero-split",
      data: { title: "Naia" },
      duration: 1000,
    },
  ],
  voice: { voiceId: "voice-123" },
  music: { prompt: "ambient pad" },
}

describe("canvakit showreel --renderer", () => {
  let configPath: string
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "showreel-cli-test-"))
    configPath = join(dir, "showreel.config.json")
    writeFileSync(configPath, JSON.stringify(VALID_CONFIG))
    runShowreelWithMock.mockClear()
    runShowreelDefaultMock.mockClear()
    agenticVisualRendererMock.mockClear()
    fakeRenderScene.mockClear()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('defaults to the agentic path (runShowreelWith, not runShowreel) when no --renderer is given', async () => {
    const code = await runShowreel(configPath, { render: true })

    expect(code).toBe(0)
    expect(runShowreelDefaultMock).not.toHaveBeenCalled()
    expect(runShowreelWithMock).toHaveBeenCalledTimes(1)
  })

  it('"agentic" selects runShowreelWith, composed with agenticVisualRenderer({ maxRounds: 2 })', async () => {
    // cache: false — this test exercises the real renderScenes closure below
    // (real cachingVisualRenderer wrapping the fake agentic renderer), and
    // the fake's clip path doesn't exist on disk for the cache to copy.
    // Cache behaviour itself is covered by showreel/src/renderer/__tests__/cache.test.ts.
    const code = await runShowreel(configPath, { render: true, renderer: "agentic", cache: false })

    expect(code).toBe(0)
    expect(runShowreelDefaultMock).not.toHaveBeenCalled()
    expect(runShowreelWithMock).toHaveBeenCalledTimes(1)

    const deps = runShowreelWithMock.mock.calls[0]?.[0]
    expect(deps).toBeDefined()

    const brand: Brand = { tokens: { accent: "#5B8CFF" } }
    const item: SceneItem = {
      kind: "scene",
      id: "intro",
      template: "hero-split",
      data: { title: "Naia" },
      duration: 1000,
    }
    const result: SceneResult = await deps!.renderScenes([item], brand, 0)

    expect(agenticVisualRendererMock).toHaveBeenCalledWith({ maxRounds: 2 })
    expect(fakeRenderScene).toHaveBeenCalledWith(item, brand)
    expect(result.clipPaths).toEqual([fakeClip.clipPath])
  })

  it('"html-still" now also routes through runShowreelWith (cache-wrapped default renderer), not the bare runShowreel, and never touches agenticVisualRenderer', async () => {
    const code = await runShowreel(configPath, { render: true, renderer: "html-still" })

    expect(code).toBe(0)
    expect(runShowreelDefaultMock).not.toHaveBeenCalled()
    expect(runShowreelWithMock).toHaveBeenCalledTimes(1)
    expect(agenticVisualRendererMock).not.toHaveBeenCalled()

    const deps = runShowreelWithMock.mock.calls[0]?.[0]
    expect(deps).toBeDefined()
    expect(typeof deps?.renderScenes).toBe("function")
  })
})
