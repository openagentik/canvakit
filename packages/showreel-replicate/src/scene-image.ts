/**
 * @canvakit/showreel-replicate — shared scene→image resolution.
 *
 * Both reel styles (`replicateAnimeVisualRenderer` video,
 * `replicateAnimeStillVisualRenderer` still) turn a `SceneItem.data` into an
 * image the exact same way: build the (possibly multi-panel) `imagePrompt`,
 * then resolve the bytes either directly via `provider.genImage` or, when a
 * `ManifestStoreConfig` is supplied, through `resolveImageAsset` so a
 * storyboard render, a still render, and a video render of the same beat
 * all reuse the identical generated image. Written once here so neither
 * renderer duplicates the Replicate call / split-screen prompt logic.
 */

import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { SceneItem } from "@canvakit/showreel"

import { resolveImageAsset } from "./manifest.js"
import type { AssetManifest } from "./manifest.js"
import type { ReplicateProvider, ReplicateProviderConfig } from "./provider.js"

/** `SceneItem.data` shape the replicate-anime styles read — renderer-agnostic (video and still share it). */
export interface ReplicateAnimeSceneData {
  imagePrompt?: string
  motionPrompt: string
  /** cast/face-lock anchor URLs, passed to `genImage` as `input_images`. */
  refs?: string[]
  /** when "split-screen", `imagePrompt` is built from `panels` instead of used directly. */
  layout?: "split-screen"
  panels?: string[]
}

/** Where a `VisualRenderer` persists/reuses generated images by human-addressable id — see `manifest.ts`. */
export interface ManifestStoreConfig {
  manifest: AssetManifest
  /** directory freshly generated PNGs are written to. Defaults to a fresh tmp dir per renderer instance. */
  outDir?: string
  /** when set, the manifest is written back to disk after every resolve. */
  manifestPath?: string
}

/**
 * Compose a single multi-panel `imagePrompt` from `data.panels` — a
 * mechanical, brand-agnostic triptych/split-screen instruction gpt-image-2
 * can render as one 16:9 frame. Falls back to `data.imagePrompt` when no
 * panels are given (so a `layout:"split-screen"` beat with a pre-composed
 * prompt still works without change).
 */
export function buildSplitScreenImagePrompt(
  data: Pick<ReplicateAnimeSceneData, "imagePrompt" | "panels">
): string {
  const panels = data.panels ?? []
  if (panels.length === 0) return data.imagePrompt ?? ""

  const panelLines = panels.map((panel, index) => `${String(index + 1)}) ${panel}`).join("; ")
  const intro = data.imagePrompt ? `${data.imagePrompt} — ` : ""
  return (
    `${intro}a single 16:9 frame split into ${String(panels.length)} vertical panels, ` +
    `each rendered in the same consistent art style: ${panelLines}.`
  )
}

export function requireString(value: unknown, sceneId: string, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`showreel-replicate: scene "${sceneId}" is missing data.${field}`)
  }
  return value
}

export async function withRetry<T>(maxRetries: number, fn: () => Promise<T>): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export interface ResolvedSceneImage {
  buffer: Buffer
  imagePrompt: string
}

/** Default lazily-created output dir for a renderer instance's manifest-store images. */
export function defaultStoreOutDir(store: ManifestStoreConfig | undefined): string | undefined {
  if (!store) return undefined
  return store.outDir ?? mkdtempSync(join(tmpdir(), "showreel-replicate-assets-"))
}

/** Build the scene's imagePrompt and resolve its image bytes — direct `genImage`, or manifest-store-mediated. */
export async function resolveSceneImage(
  provider: Pick<ReplicateProvider, "genImage">,
  providerConfig: ReplicateProviderConfig | undefined,
  store: ManifestStoreConfig | undefined,
  storeOutDir: string | undefined,
  item: SceneItem
): Promise<ResolvedSceneImage> {
  const data = item.data as unknown as ReplicateAnimeSceneData
  const imagePrompt =
    data.layout === "split-screen"
      ? buildSplitScreenImagePrompt(data)
      : requireString(data.imagePrompt, item.id, "imagePrompt")
  const refs = Array.isArray(data.refs) ? data.refs.filter((ref): ref is string => typeof ref === "string") : undefined

  if (store) {
    const result = await resolveImageAsset({
      manifest: store.manifest,
      id: item.id,
      beatId: item.id,
      prompt: imagePrompt,
      refs,
      provider,
      providerConfig,
      outDir: storeOutDir ?? mkdtempSync(join(tmpdir(), "showreel-replicate-assets-")),
    })
    return { buffer: result.buffer, imagePrompt }
  }

  const image = await provider.genImage({ prompt: imagePrompt, refs }, providerConfig)
  return { buffer: image.buffer, imagePrompt }
}
