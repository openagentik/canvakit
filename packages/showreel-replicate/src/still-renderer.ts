/**
 * @canvakit/showreel-replicate — `replicateAnimeStillVisualRenderer`.
 *
 * The still/pre-render counterpart to `replicateAnimeVisualRenderer`:
 * resolves the SAME `SceneItem.data → imagePrompt` (split-screen included)
 * through `resolveSceneImage` — reusing `genImage` + the manifest-aware
 * asset store, so a still render and a video render of the same beat share
 * the identical generated image — then encodes the still directly to an
 * exact-duration mp4 via ffmpeg (`-loop 1 -t <durationMs/1000>`, mirroring
 * `@canvakit/showreel`'s own `encodeStillToMp4`). No `genVideo` call — a
 * still beat never animates.
 */

import { spawn } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { cachingVisualRenderer } from "@canvakit/showreel"
import type { Brand, RenderedClip, SceneCacheOptions, SceneItem, VisualRenderer } from "@canvakit/showreel"

import { replicateProvider } from "./provider.js"
import type { ReplicateProvider, ReplicateProviderConfig } from "./provider.js"
import { defaultStoreOutDir, resolveSceneImage, withRetry } from "./scene-image.js"
import type { ManifestStoreConfig } from "./scene-image.js"

export interface ReplicateAnimeStillVisualRendererConfig extends ReplicateProviderConfig {
  /** Injectable provider — only `genImage` is called. The real Replicate one by default, a fake in tests. */
  provider?: Pick<ReplicateProvider, "genImage">
  /** Per-beat retry count on a transient Replicate/network failure. Default 2. */
  maxRetries?: number
  /** ffmpeg output framerate. Default 30 (mirrors `@canvakit/showreel`'s html-still renderer). */
  fps?: number
  /** Where rendered clips land; defaults to a fresh tmp dir. */
  outDir?: string
  /** Content-addressed cache wrapping (see `cachingVisualRenderer`). `false` disables it. Defaults to `false` when `store` is set — the manifest is the reuse layer then. */
  cache?: SceneCacheOptions | false
  /** ID'd asset manifest — shared with `replicateAnimeVisualRenderer` so a still and a video render of the same beat reuse the same generated image. */
  store?: ManifestStoreConfig
}

const DEFAULT_FPS = 30

/** A `VisualRenderer` where each scene clip is a still (image → exact-duration mp4, no animation). */
export function replicateAnimeStillVisualRenderer(
  config: ReplicateAnimeStillVisualRendererConfig = {}
): VisualRenderer {
  const provider = config.provider ?? replicateProvider
  const maxRetries = config.maxRetries ?? 2
  const storeOutDir = defaultStoreOutDir(config.store)

  const raw: VisualRenderer = {
    async renderScene(item: SceneItem, brand: Brand): Promise<RenderedClip> {
      return withRetry(maxRetries, () => renderOneStillScene(provider, config, storeOutDir, item, brand))
    },
  }

  const cacheOpt = config.cache ?? (config.store ? false : {})
  return cacheOpt === false ? raw : cachingVisualRenderer(raw, cacheOpt)
}

async function renderOneStillScene(
  provider: Pick<ReplicateProvider, "genImage">,
  config: ReplicateAnimeStillVisualRendererConfig,
  storeOutDir: string | undefined,
  item: SceneItem,
  _brand: Brand
): Promise<RenderedClip> {
  const { buffer: imageBuffer } = await resolveSceneImage(provider, config, config.store, storeOutDir, item)

  const outDir = config.outDir ?? mkdtempSync(join(tmpdir(), "showreel-replicate-still-"))
  const stillPath = join(outDir, `${item.id}-still.png`)
  writeFileSync(stillPath, imageBuffer)

  const clipPath = join(outDir, `${item.id}.mp4`)
  await encodeStillToMp4(stillPath, item.duration, config.fps ?? DEFAULT_FPS, clipPath)

  return { clipPath, durationMs: item.duration }
}

/**
 * Encode a single still image into an exact-duration mp4 — mirrors
 * `@canvakit/showreel`'s `renderer/index.ts` `encodeStillToMp4` (the
 * shipped html-still renderer's own last step): `ffmpeg -loop 1 -t
 * <durationMs/1000>`.
 */
function encodeStillToMp4(stillPath: string, durationMs: number, fps: number, outPath: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const ff = spawn(
      "ffmpeg",
      [
        "-y",
        "-loop",
        "1",
        "-i",
        stillPath,
        "-t",
        String(durationMs / 1000),
        "-r",
        String(fps),
        "-pix_fmt",
        "yuv420p",
        // even dimensions — a generated PNG's size may be odd, and
        // yuv420p requires width/height divisible by 2
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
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
      if (code === 0) resolvePromise()
      else reject(new Error(`encodeStillToMp4: ffmpeg exited ${String(code)}: ${stderr.slice(-500)}`))
    })
  })
}
