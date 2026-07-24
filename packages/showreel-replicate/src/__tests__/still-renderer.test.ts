/**
 * `replicateAnimeStillVisualRenderer` — a FAKE `genImage`-only provider
 * returns a real (ffmpeg-generated) fixture PNG so `encodeStillToMp4`'s
 * ffmpeg call has real, decodable bytes to loop — mirrors
 * `run.voice-first.test.ts`'s real-silent-mp3 fixture pattern. No network,
 * no `genVideo`/`uploadAnchor` call. Asserts the still renderer produces an
 * exact-duration mp4 and shares image reuse with the manifest store.
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "@canvakit/showreel"

import { createEmptyManifest } from "../manifest.js"
import type { GenImageInput, GenImageResult, ReplicateProvider } from "../provider.js"
import { replicateAnimeStillVisualRenderer } from "../still-renderer.js"

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

/** A real, decodable 64x64 PNG — stands in for a genImage result. */
function generateFixturePng(): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "showreel-replicate-still-fixture-"))
  const outPath = join(dir, "fixture.png")
  execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", "-update", "1", outPath])
  return readFileSync(outPath)
}

function probeDurationMs(path: string): number {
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

class FakeStillProvider implements Pick<ReplicateProvider, "genImage"> {
  calls: GenImageInput[] = []
  #fixture: Buffer

  constructor(fixture: Buffer) {
    this.#fixture = fixture
  }

  async genImage(input: GenImageInput): Promise<GenImageResult> {
    this.calls.push(input)
    return { buffer: this.#fixture, url: "https://replicate.delivery/fixture.png" }
  }
}

const BRAND: Brand = { tokens: {} }
const DURATION_TOLERANCE_MS = 150

describe.skipIf(!hasFfmpeg())("replicateAnimeStillVisualRenderer", () => {
  let outDir: string

  it("encodes a still image to an exact-duration mp4, no genVideo/uploadAnchor call", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-still-test-"))
    const provider = new FakeStillProvider(generateFixturePng())
    const renderer = replicateAnimeStillVisualRenderer({ provider, cache: false, outDir })

    const item: SceneItem = {
      kind: "scene",
      id: "beat-01",
      template: "replicate:anime",
      data: { imagePrompt: "a hero anime frame", motionPrompt: "unused for stills" },
      duration: 2000,
    }

    const clip = await renderer.renderScene(item, BRAND)

    expect(provider.calls).toEqual([{ prompt: "a hero anime frame", refs: undefined }])
    expect(clip.durationMs).toBe(2000)
    expect(existsSync(clip.clipPath)).toBe(true)

    const measuredMs = probeDurationMs(clip.clipPath)
    expect(measuredMs).toBeGreaterThanOrEqual(2000 - DURATION_TOLERANCE_MS)
    expect(measuredMs).toBeLessThanOrEqual(2000 + DURATION_TOLERANCE_MS)

    rmSync(outDir, { recursive: true, force: true })
  })

  it("does not require motionPrompt — a still-only beat with no motionPrompt still renders", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-still-test-"))
    const provider = new FakeStillProvider(generateFixturePng())
    const renderer = replicateAnimeStillVisualRenderer({ provider, cache: false, outDir })

    const item: SceneItem = {
      kind: "scene",
      id: "beat-still-only",
      template: "replicate:anime",
      data: { imagePrompt: "a still frame" },
      duration: 1000,
    }

    const clip = await renderer.renderScene(item, BRAND)
    expect(clip.durationMs).toBe(1000)

    rmSync(outDir, { recursive: true, force: true })
  })

  it("reuses the same generated image via a manifest store — a second beat with the same prompt makes zero extra genImage calls", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-still-test-"))
    const provider = new FakeStillProvider(generateFixturePng())
    const manifest = createEmptyManifest()
    const renderer = replicateAnimeStillVisualRenderer({
      provider,
      outDir,
      store: { manifest, outDir: join(outDir, "assets") },
    })

    const itemA: SceneItem = {
      kind: "scene",
      id: "beat-shared",
      template: "replicate:anime",
      data: { imagePrompt: "shared prompt", motionPrompt: "m" },
      duration: 1500,
    }
    await renderer.renderScene(itemA, BRAND)
    expect(provider.calls).toHaveLength(1)

    // same id + same prompt/refs — the manifest store should skip genImage entirely
    await renderer.renderScene(itemA, BRAND)
    expect(provider.calls).toHaveLength(1)

    rmSync(outDir, { recursive: true, force: true })
  })
})
