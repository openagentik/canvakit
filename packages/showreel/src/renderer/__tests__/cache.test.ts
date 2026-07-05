/**
 * `cachingVisualRenderer` — content-addressed scene render cache. No
 * Chrome/ffmpeg/daemon involved: the wrapped `inner` is a fake that just
 * counts calls and writes a small real file to `clipPath`, so a HIT can be
 * told apart from a MISS purely by call count + file contents.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "../../core/index.js"
import type { RenderedClip, VisualRenderer } from "../index.js"
import { cachingVisualRenderer } from "../cache.js"

const brand: Brand = { tokens: { accent: "#5B8CFF" } }

const item: SceneItem = {
  kind: "scene",
  id: "intro",
  template: "hero-split",
  data: { title: "Naia", subtitle: "Relational AI" },
  duration: 2500,
}

/** A fake `VisualRenderer` that counts calls and writes a real (small, non-empty) clip. */
function createFakeInner(): {
  renderer: VisualRenderer
  calls: () => number
  disposeCalls: () => number
} {
  let calls = 0
  let disposeCalls = 0
  const renderer: VisualRenderer = {
    async renderScene(renderItem: SceneItem): Promise<RenderedClip> {
      calls += 1
      const outDir = mkdtempSync(join(tmpdir(), "fake-inner-"))
      const clipPath = join(outDir, `${renderItem.id}-${String(calls)}.mp4`)
      writeFileSync(clipPath, `fake-clip-content-${String(calls)}`)
      return { clipPath, durationMs: renderItem.duration }
    },
    async dispose(): Promise<void> {
      disposeCalls += 1
    },
  }
  return { renderer, calls: () => calls, disposeCalls: () => disposeCalls }
}

describe("cachingVisualRenderer", () => {
  let cacheDir: string
  const cleanupDirs: string[] = []

  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), "scene-cache-test-"))
    cleanupDirs.push(cacheDir)
  })

  afterEach(() => {
    for (const dir of cleanupDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("(a) a HIT short-circuits inner — same item+brand renders inner once, second call reuses the cached clip", async () => {
    const fake = createFakeInner()
    const renderer = cachingVisualRenderer(fake.renderer, { dir: cacheDir })

    const first = await renderer.renderScene(item, brand)
    expect(fake.calls()).toBe(1)
    expect(existsSync(first.clipPath)).toBe(true)

    const second = await renderer.renderScene(item, brand)
    expect(fake.calls()).toBe(1)
    expect(existsSync(second.clipPath)).toBe(true)
    expect(readFileSync(second.clipPath, "utf8")).toBe("fake-clip-content-1")
  })

  it("(b) different `data` misses the cache — inner renders twice", async () => {
    const fake = createFakeInner()
    const renderer = cachingVisualRenderer(fake.renderer, { dir: cacheDir })

    await renderer.renderScene(item, brand)
    await renderer.renderScene({ ...item, data: { title: "Different" } }, brand)

    expect(fake.calls()).toBe(2)
  })

  it("(c) a different `salt` produces a distinct key — inner renders twice", async () => {
    const fake = createFakeInner()
    const rendererA = cachingVisualRenderer(fake.renderer, { dir: cacheDir, salt: "engine-a:v1" })
    const rendererB = cachingVisualRenderer(fake.renderer, { dir: cacheDir, salt: "engine-b:v1" })

    await rendererA.renderScene(item, brand)
    await rendererB.renderScene(item, brand)

    expect(fake.calls()).toBe(2)
  })

  it("(d) enabled:false always delegates to inner and touches no disk", async () => {
    const fake = createFakeInner()
    const renderer = cachingVisualRenderer(fake.renderer, { dir: cacheDir, enabled: false })

    await renderer.renderScene(item, brand)
    await renderer.renderScene(item, brand)

    expect(fake.calls()).toBe(2)
    expect(existsSync(cacheDir)).toBe(true)
    expect(readdirSync(cacheDir)).toEqual([])
  })

  it("(e) dispose forwards to inner's dispose", async () => {
    const fake = createFakeInner()
    const renderer = cachingVisualRenderer(fake.renderer, { dir: cacheDir })

    await renderer.dispose?.()

    expect(fake.disposeCalls()).toBe(1)
  })

  it("(f) a HIT never returns the cache file's own path — it's always a fresh copy", async () => {
    const fake = createFakeInner()
    const renderer = cachingVisualRenderer(fake.renderer, { dir: cacheDir })

    await renderer.renderScene(item, brand)
    const second = await renderer.renderScene(item, brand)

    const cacheFiles = readdirSync(cacheDir)
    expect(cacheFiles).toHaveLength(1)
    const cachedPath = join(cacheDir, cacheFiles[0] as string)
    expect(second.clipPath).not.toBe(cachedPath)
  })
})
