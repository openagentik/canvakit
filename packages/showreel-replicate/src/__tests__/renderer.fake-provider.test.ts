/**
 * Loop test for `replicateAnimeVisualRenderer` — injects a FAKE
 * `ReplicateProvider` (no Replicate API, no credits) and asserts the
 * renderer's `SceneItem.data → prompt` mapping contract, mirroring
 * `showreel-agentic/src/__tests__/renderer.fake-agent.test.ts`.
 */

import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "@canvakit/showreel"

import { buildSplitScreenImagePrompt, replicateAnimeVisualRenderer } from "../renderer.js"
import type {
  GenImageInput,
  GenImageResult,
  GenVideoInput,
  GenVideoResult,
  ReplicateProvider,
  UploadAnchorResult,
} from "../provider.js"

class FakeReplicateProvider implements ReplicateProvider {
  genImageCalls: GenImageInput[] = []
  uploadFilenames: string[] = []
  genVideoCalls: GenVideoInput[] = []
  genImageFailuresRemaining = 0

  async genImage(input: GenImageInput): Promise<GenImageResult> {
    this.genImageCalls.push(input)
    if (this.genImageFailuresRemaining > 0) {
      this.genImageFailuresRemaining -= 1
      throw new Error("transient Replicate error")
    }
    return { buffer: Buffer.from("fake-image-bytes"), url: "https://replicate.delivery/fake-image.png" }
  }

  async uploadAnchor(_buffer: Buffer, filename: string): Promise<UploadAnchorResult> {
    this.uploadFilenames.push(filename)
    return { url: "https://api.replicate.com/v1/files/fake-anchor" }
  }

  async genVideo(input: GenVideoInput): Promise<GenVideoResult> {
    this.genVideoCalls.push(input)
    return { buffer: Buffer.from("fake-video-bytes"), url: "https://replicate.delivery/fake-video.mp4" }
  }
}

const BRAND: Brand = { tokens: {} }

describe("replicateAnimeVisualRenderer (fake provider loop)", () => {
  let outDir: string

  afterEach(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  })

  it("maps a normal beat's data to genImage/uploadAnchor/genVideo and returns the declared duration", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-test-"))
    const provider = new FakeReplicateProvider()
    const renderer = replicateAnimeVisualRenderer({ provider, cache: false, outDir })

    const item: SceneItem = {
      kind: "scene",
      id: "beat-01",
      template: "replicate:anime",
      data: {
        imagePrompt: "a hero anime frame, warm morning light",
        motionPrompt: "slow pan left, wind in the hair",
        refs: ["https://anchor/cast.png"],
      },
      duration: 4200,
    }

    const clip = await renderer.renderScene(item, BRAND)

    expect(provider.genImageCalls).toEqual([
      { prompt: "a hero anime frame, warm morning light", refs: ["https://anchor/cast.png"] },
    ])
    expect(provider.uploadFilenames).toEqual(["beat-01.png"])
    expect(provider.genVideoCalls).toEqual([
      {
        imageUrl: "https://api.replicate.com/v1/files/fake-anchor",
        prompt: "slow pan left, wind in the hair",
        resolution: undefined,
      },
    ])
    expect(clip.durationMs).toBe(4200)
    expect(existsSync(clip.clipPath)).toBe(true)
  })

  it("builds a multi-panel imagePrompt when data.layout is split-screen", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-test-"))
    const provider = new FakeReplicateProvider()
    const renderer = replicateAnimeVisualRenderer({ provider, cache: false, outDir })

    const item: SceneItem = {
      kind: "scene",
      id: "beat-03-overwhelm",
      template: "replicate:anime",
      data: {
        motionPrompt: "static hold, subtle zoom",
        layout: "split-screen",
        panels: ["invoices piling up on a desk", "a phone ringing off the hook", "a wall of missed messages"],
      },
      duration: 4000,
    }

    const clip = await renderer.renderScene(item, BRAND)

    expect(provider.genImageCalls).toHaveLength(1)
    const prompt = provider.genImageCalls[0]?.prompt ?? ""
    expect(prompt).toContain("split into 3 vertical panels")
    expect(prompt).toContain("1) invoices piling up on a desk")
    expect(prompt).toContain("2) a phone ringing off the hook")
    expect(prompt).toContain("3) a wall of missed messages")
    expect(clip.durationMs).toBe(4000)
  })

  it("falls back to data.imagePrompt when layout is split-screen but panels is empty", () => {
    expect(buildSplitScreenImagePrompt({ imagePrompt: "already composed", panels: [] })).toBe("already composed")
  })

  it("retries a transient genImage failure up to maxRetries then succeeds", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-test-"))
    const provider = new FakeReplicateProvider()
    provider.genImageFailuresRemaining = 1
    const renderer = replicateAnimeVisualRenderer({ provider, cache: false, outDir, maxRetries: 2 })

    const item: SceneItem = {
      kind: "scene",
      id: "beat-retry",
      template: "replicate:anime",
      data: { imagePrompt: "p", motionPrompt: "m" },
      duration: 1000,
    }

    const clip = await renderer.renderScene(item, BRAND)
    expect(provider.genImageCalls).toHaveLength(2)
    expect(clip.durationMs).toBe(1000)
  })

  it("throws when a scene is missing required data fields", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-test-"))
    const provider = new FakeReplicateProvider()
    const renderer = replicateAnimeVisualRenderer({ provider, cache: false, outDir, maxRetries: 0 })

    const item: SceneItem = {
      kind: "scene",
      id: "beat-missing",
      template: "replicate:anime",
      data: { imagePrompt: "p" },
      duration: 1000,
    }

    await expect(renderer.renderScene(item, BRAND)).rejects.toThrow(/missing data.motionPrompt/)
  })
})
