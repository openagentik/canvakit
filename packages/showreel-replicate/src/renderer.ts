/**
 * @canvakit/showreel-replicate — `replicateAnimeVisualRenderer`.
 *
 * Installs the Replicate pipeline as a `VisualRenderer` for
 * `@canvakit/showreel` (see `renderer/index.ts` in that package):
 * `renderScene` resolves the scene's image via `resolveSceneImage` (direct
 * `genImage`, or manifest-store-mediated — see `scene-image.ts`), then runs
 * `uploadAnchor → genVideo` (the anchor re-host beats the ~1h
 * `replicate.delivery` expiry across a multi-beat run) and returns
 * `{ clipPath, durationMs: item.duration }` — assembly conforms the real
 * ~5s clip to the declared slot, same contract the html-still and agentic
 * renderers honor. Wrapped in `cachingVisualRenderer` by default (unless a
 * manifest `store` is configured, in which case the store's per-image reuse
 * is the primary cache and the clip is re-encoded fresh each render) so a
 * re-run only regenerates beats whose prompt/data actually changed.
 */

import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { cachingVisualRenderer } from "@canvakit/showreel"
import type { Brand, RenderedClip, SceneCacheOptions, SceneItem, VisualRenderer } from "@canvakit/showreel"

import { replicateProvider } from "./provider.js"
import type { ReplicateProvider, ReplicateProviderConfig } from "./provider.js"
import { defaultStoreOutDir, requireString, resolveSceneImage, withRetry } from "./scene-image.js"
import type { ManifestStoreConfig, ReplicateAnimeSceneData } from "./scene-image.js"

export { buildSplitScreenImagePrompt } from "./scene-image.js"
export type { ManifestStoreConfig, ReplicateAnimeSceneData } from "./scene-image.js"

export interface ReplicateAnimeVisualRendererConfig extends ReplicateProviderConfig {
  /** Injectable provider — the real Replicate one by default, a fake in tests. */
  provider?: ReplicateProvider
  /** Per-beat retry count on a transient Replicate/network failure. Default 2. */
  maxRetries?: number
  /** seedance output resolution. Default "480p" (mirrors gen.mjs). */
  resolution?: string
  /** Where rendered clips land; defaults to a fresh tmp dir. */
  outDir?: string
  /** Content-addressed cache wrapping (see `cachingVisualRenderer`). `false` disables it. Defaults to `false` when `store` is set — the manifest is the reuse layer then. */
  cache?: SceneCacheOptions | false
  /** ID'd asset manifest — reuses the same generated image a storyboard/still render already produced for this beat. */
  store?: ManifestStoreConfig
}

/** A `VisualRenderer` where each scene clip is produced via Replicate (image → anchor → video). */
export function replicateAnimeVisualRenderer(
  config: ReplicateAnimeVisualRendererConfig = {}
): VisualRenderer {
  const provider = config.provider ?? replicateProvider
  const maxRetries = config.maxRetries ?? 2
  const storeOutDir = defaultStoreOutDir(config.store)

  const raw: VisualRenderer = {
    async renderScene(item: SceneItem, brand: Brand): Promise<RenderedClip> {
      return withRetry(maxRetries, () => renderOneScene(provider, config, storeOutDir, item, brand))
    },
  }

  const cacheOpt = config.cache ?? (config.store ? false : {})
  return cacheOpt === false ? raw : cachingVisualRenderer(raw, cacheOpt)
}

async function renderOneScene(
  provider: ReplicateProvider,
  config: ReplicateAnimeVisualRendererConfig,
  storeOutDir: string | undefined,
  item: SceneItem,
  _brand: Brand
): Promise<RenderedClip> {
  const data = item.data as unknown as ReplicateAnimeSceneData
  const motionPrompt = requireString(data.motionPrompt, item.id, "motionPrompt")

  const { buffer: imageBuffer } = await resolveSceneImage(provider, config, config.store, storeOutDir, item)

  const anchor = await provider.uploadAnchor(imageBuffer, `${item.id}.png`, config)
  const video = await provider.genVideo(
    { imageUrl: anchor.url, prompt: motionPrompt, resolution: config.resolution },
    config
  )

  const outDir = config.outDir ?? mkdtempSync(join(tmpdir(), "showreel-replicate-"))
  const clipPath = join(outDir, `${item.id}.mp4`)
  writeFileSync(clipPath, video.buffer)

  return { clipPath, durationMs: item.duration }
}
