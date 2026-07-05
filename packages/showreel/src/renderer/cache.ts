/**
 * @canvakit/showreel — content-addressed scene render cache.
 *
 * `cachingVisualRenderer` decorates ANY `VisualRenderer` (html-still,
 * agentic, or a future engine) with a disk cache keyed by a stable hash of
 * the scene's template + data + duration + brand (+ an opaque engine
 * `salt`). A hit short-circuits the inner renderer entirely; a miss
 * renders once through `inner` and stores an atomic copy for next time.
 * This is a pure decorator — it never touches `renderScenesWith` or the
 * orchestrator's scene concurrency, so it composes identically whichever
 * engine (and whatever concurrency) wraps it.
 */

import { createHash, randomUUID } from "node:crypto"
import { copyFile, mkdir, mkdtemp, rename, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Brand, SceneItem } from "../core/index.js"
import type { RenderedClip, VisualRenderer } from "./index.js"

export interface SceneCacheOptions {
  /** Cache directory. Default: `<cwd>/.canvakit/scene-cache`. */
  dir?: string
  /** Cache active? Default true. `false` ⇒ always delegates to `inner` (no disk touched). */
  enabled?: boolean
  /**
   * Opaque salt mixed into the hash — identifies the ENGINE + its version
   * + its params (e.g. `maxRounds`). Ensures an html-still clip never
   * satisfies an agentic cache key, and vice versa.
   */
  salt?: string
}

/** The exact shape hashed into a cache key — see `stableStringify` below. */
interface CacheKeyInput {
  template: string
  data: SceneItem["data"] | null
  duration: number
  brand: Brand
  salt: string
}

/** Wrap `inner` with a content-addressed disk cache, keyed by scene + brand + salt. */
export function cachingVisualRenderer(
  inner: VisualRenderer,
  opts: SceneCacheOptions = {}
): VisualRenderer {
  const enabled = opts.enabled ?? true
  const dir = opts.dir ?? join(process.cwd(), ".canvakit", "scene-cache")
  const salt = opts.salt ?? ""

  return {
    async renderScene(item: SceneItem, brand: Brand): Promise<RenderedClip> {
      if (!enabled) {
        return inner.renderScene(item, brand)
      }

      const hash = hashCacheKey({
        template: item.template,
        data: item.data ?? null,
        duration: item.duration,
        brand,
        salt,
      })
      const cachePath = join(dir, `${hash}.mp4`)

      const cachedSize = await fileSizeSafe(cachePath)
      if (cachedSize !== null && cachedSize > 0) {
        return { clipPath: await copyToFreshOutPath(cachePath, item.id), durationMs: item.duration }
      }

      const clip = await inner.renderScene(item, brand)
      await storeInCache(dir, hash, clip.clipPath)
      return clip
    },

    async dispose(): Promise<void> {
      await inner.dispose?.()
    },
  }
}

function hashCacheKey(value: CacheKeyInput): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex")
}

/**
 * `JSON.stringify` with a replacer that sorts object keys at every depth —
 * so the key order authors happen to write in `data`/`brand` never churns
 * the hash. Arrays keep their element order (order is meaningful there).
 * `JSON.stringify`'s replacer is invoked once per key as it descends, so
 * returning a re-keyed (sorted) object at each level is enough to sort the
 * whole tree — no separate recursive walk needed.
 */
function stableStringify(value: CacheKeyInput): string {
  return JSON.stringify(value, (_key, val) =>
    val !== null && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.keys(val).sort().map(key => [key, val[key]]))
      : val
  )
}

/** Stat a path's size, or `null` if it doesn't exist / can't be read. */
async function fileSizeSafe(path: string): Promise<number | null> {
  try {
    const info = await stat(path)
    return info.size
  } catch {
    return null
  }
}

/** Copy a cache HIT to a fresh tmp path — callers must get their own file, never the cache's. */
async function copyToFreshOutPath(cachePath: string, sceneId: string): Promise<string> {
  const freshDir = await mkdtemp(join(tmpdir(), "showreel-cache-hit-"))
  const outPath = join(freshDir, `${sceneId}.mp4`)
  await copyFile(cachePath, outPath)
  return outPath
}

/**
 * Store a MISS's clip into the cache atomically: copy into a uniquely-named
 * `.tmp` file in the same directory, then `rename` over the final path —
 * a crash mid-copy leaves an orphan `.tmp`, never a truncated cache entry.
 */
async function storeInCache(dir: string, hash: string, clipPath: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const tmpPath = join(dir, `${hash}.${randomUUID()}.tmp`)
  await copyFile(clipPath, tmpPath)
  await rename(tmpPath, join(dir, `${hash}.mp4`))
}
