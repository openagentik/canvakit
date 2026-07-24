/**
 * The ID'd asset manifest — `resolveImageAsset` reuse and `editAsset`
 * invalidation, against a FAKE provider (no Replicate, no network). No
 * ffmpeg needed — pure manifest/filesystem logic.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import type { GenImageInput, GenImageResult, ReplicateProvider } from "../provider.js"
import {
  clearAssetStale,
  computeSourceHash,
  createEmptyManifest,
  editAsset,
  loadManifest,
  resolveImageAsset,
  saveManifest,
} from "../manifest.js"

class FakeGenImageProvider implements Pick<ReplicateProvider, "genImage"> {
  calls: GenImageInput[] = []

  async genImage(input: GenImageInput): Promise<GenImageResult> {
    this.calls.push(input)
    return { buffer: Buffer.from(`image-bytes:${input.prompt}`), url: `https://replicate.delivery/${String(this.calls.length)}.png` }
  }
}

describe("resolveImageAsset", () => {
  let outDir: string

  afterEach(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  })

  it("generates once, then reuses zero-provider-calls on a matching sourceHash", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-manifest-test-"))
    const provider = new FakeGenImageProvider()
    const manifest = createEmptyManifest()

    const first = await resolveImageAsset({
      manifest,
      id: "beat-01",
      beatId: "beat-01",
      prompt: "a hero anime frame",
      refs: ["https://anchor/cast.png"],
      provider,
      outDir,
    })
    expect(first.reused).toBe(false)
    expect(provider.calls).toHaveLength(1)
    expect(existsSync(first.entry.filePath)).toBe(true)

    // second call — identical prompt/refs/model — must NOT call the provider again
    const second = await resolveImageAsset({
      manifest,
      id: "beat-01",
      beatId: "beat-01",
      prompt: "a hero anime frame",
      refs: ["https://anchor/cast.png"],
      provider,
      outDir,
    })
    expect(second.reused).toBe(true)
    expect(provider.calls).toHaveLength(1) // still 1 — the reuse made zero provider calls
    expect(second.entry).toEqual(first.entry)
    expect(second.buffer.toString()).toBe("image-bytes:a hero anime frame")
  })

  it("regenerates when the prompt (and so the sourceHash) changes", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-manifest-test-"))
    const provider = new FakeGenImageProvider()
    const manifest = createEmptyManifest()

    await resolveImageAsset({ manifest, id: "beat-01", beatId: "beat-01", prompt: "v1", provider, outDir })
    const changed = await resolveImageAsset({ manifest, id: "beat-01", beatId: "beat-01", prompt: "v2", provider, outDir })

    expect(changed.reused).toBe(false)
    expect(provider.calls).toHaveLength(2)
    expect(manifest.assets["beat-01"]?.prompt).toBe("v2")
  })

  it("computeSourceHash is stable for the same input and differs when refs/model change", () => {
    const a = computeSourceHash({ prompt: "p", refs: ["r1"], model: "m" })
    const b = computeSourceHash({ prompt: "p", refs: ["r1"], model: "m" })
    const c = computeSourceHash({ prompt: "p", refs: ["r2"], model: "m" })
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })

  it("round-trips through loadManifest/saveManifest, and a missing file loads as empty", () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-manifest-test-"))
    const manifestPath = join(outDir, "assets.json")

    expect(loadManifest(manifestPath)).toEqual({ version: 1, assets: {} })

    const manifest = createEmptyManifest()
    manifest.assets["beat-01"] = {
      id: "beat-01",
      beatId: "beat-01",
      kind: "image",
      prompt: "p",
      refs: [],
      model: "openai/gpt-image-2",
      filePath: "/tmp/beat-01.png",
      createdAt: "2026-01-01T00:00:00.000Z",
      sourceHash: "abc",
    }
    saveManifest(manifestPath, manifest)
    expect(JSON.parse(readFileSync(manifestPath, "utf8"))).toEqual(manifest)
    expect(loadManifest(manifestPath)).toEqual(manifest)
  })
})

describe("editAsset", () => {
  let outDir: string

  afterEach(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  })

  it("regenerates only the targeted asset — every other manifest entry is untouched", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-manifest-test-"))
    const provider = new FakeGenImageProvider()
    const manifest = createEmptyManifest()

    await resolveImageAsset({ manifest, id: "beat-a", beatId: "beat-a", prompt: "prompt-a", provider, outDir })
    await resolveImageAsset({ manifest, id: "beat-b", beatId: "beat-b", prompt: "prompt-b", provider, outDir })
    expect(provider.calls).toHaveLength(2)

    const beforeB = manifest.assets["beat-b"]

    const edited = await editAsset(manifest, "beat-a", { imagePrompt: "prompt-a-v2" }, { provider })

    // exactly one more provider call — the edit — nothing for beat-b
    expect(provider.calls).toHaveLength(3)
    expect(provider.calls[2]?.prompt).toBe("prompt-a-v2")

    expect(edited.prompt).toBe("prompt-a-v2")
    expect(manifest.assets["beat-a"]).toEqual(edited)
    expect(edited.stale).toBe(true)

    // beat-b's entry is byte-for-byte unchanged
    expect(manifest.assets["beat-b"]).toEqual(beforeB)
  })

  it("throws editing an asset id that was never resolved", async () => {
    const provider = new FakeGenImageProvider()
    const manifest = createEmptyManifest()
    await expect(editAsset(manifest, "does-not-exist", { imagePrompt: "x" }, { provider })).rejects.toThrow(
      /no asset "does-not-exist"/
    )
  })

  it("clearAssetStale flips the marker back off", async () => {
    outDir = mkdtempSync(join(tmpdir(), "showreel-replicate-manifest-test-"))
    const provider = new FakeGenImageProvider()
    const manifest = createEmptyManifest()
    await resolveImageAsset({ manifest, id: "beat-a", beatId: "beat-a", prompt: "p", provider, outDir })
    await editAsset(manifest, "beat-a", { imagePrompt: "p2" }, { provider })
    expect(manifest.assets["beat-a"]?.stale).toBe(true)

    clearAssetStale(manifest, "beat-a")
    expect(manifest.assets["beat-a"]?.stale).toBe(false)
  })
})
