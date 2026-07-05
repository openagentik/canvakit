/**
 * @canvakit/showreel — VisualRenderer: the pluggable seam for turning one
 * scene into an exact-duration video clip. Mirrors @canvakit/export's
 * `ChromeRenderer`/`resolveRenderer`: an interface + a resolver + a
 * zero-dependency shipped default (`htmlStillVisualRenderer`), with room to
 * inject another engine (e.g. `@canvakit/showreel-remotion`'s
 * `remotionVisualRenderer`) via `resolveVisualRenderer({ renderer })`.
 *
 * The shipped default renders a scene's template to a static HTML/CSS page,
 * screenshots it with headless Chrome, and encodes the still into an
 * exact-duration mp4 via ffmpeg — the same logic `renderScenes` always ran,
 * now behind the interface.
 */

import { spawn } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import puppeteer from "puppeteer-core"

import type { FilesystemLike } from "@canvakit/core"

import type { Brand, SceneItem } from "../core/index.js"
import { findChrome } from "../browser/index.js"
import { createLocalFs } from "../brand/node-fs.js"
import { renderCanva } from "../templates/render-canva.js"
import { resolveSceneTemplate } from "../templates/registry.js"
import { cachingVisualRenderer } from "./cache.js"
import type { SceneCacheOptions } from "./cache.js"

export { cachingVisualRenderer, type SceneCacheOptions } from "./cache.js"

/** One rendered scene clip — an exact-duration mp4 + the duration it claims. */
export interface RenderedClip {
  /** absolute path to the rendered clip (mp4) */
  clipPath: string
  /** the clip's real playback duration, in ms */
  durationMs: number
}

/** Turn one scene into an exact-duration video clip. Mirrors ChromeRenderer. */
export interface VisualRenderer {
  renderScene(item: SceneItem, brand: Brand): Promise<RenderedClip>
  /**
   * Release any resources held across `renderScene` calls (e.g. a shared
   * headless browser). Called once per batch by `renderScenesWith`; a
   * renderer stays usable after — the next `renderScene` re-acquires lazily.
   */
  dispose?(): Promise<void>
}

export interface ResolveVisualRendererOptions {
  /** An explicit renderer to use (e.g. a Remotion-backed adapter). Wins. */
  renderer?: VisualRenderer
  /**
   * Wrap the resolved renderer with the content-addressed scene cache
   * (see `./cache.js`). Absent, or `enabled: false`, leaves the resolved
   * renderer untouched — same behaviour as before this option existed.
   */
  cache?: SceneCacheOptions
}

/**
 * Pick the renderer for scene clips — injection > the shipped HTML/still
 * default. Returns a FRESH `htmlStillVisualRenderer` instance per call
 * (rather than a shared singleton): `renderScenes()` calls this once per
 * invocation, and the orchestrator may run several such invocations
 * CONCURRENTLY (independent scenes) — each needs its own private
 * browser/dispose lifecycle so one call's teardown can never race another's
 * in-flight render.
 */
export function resolveVisualRenderer(
  opts: ResolveVisualRendererOptions = {}
): VisualRenderer {
  const base = opts.renderer ?? createHtmlStillVisualRenderer()
  return opts.cache ? cachingVisualRenderer(base, opts.cache) : base
}

const SCENE_VIEWPORT = { width: 1920, height: 1080, dpr: 2 }
const SCENE_FPS = 30

/**
 * The zero-dependency default: a scene lasts its declared `duration` — so
 * its measured slice is deterministic (no waitFor, no measurement, no
 * screencast — the content is static, so there's nothing to record
 * frame-by-frame).
 */
function createHtmlStillVisualRenderer(): VisualRenderer {
  // One browser shared across renderScene calls made on THIS instance
  // (launched lazily, torn down by dispose()) — a per-scene launch
  // multiplies Chrome cold-start by the scene count for nothing when a
  // single instance renders several scenes back to back.
  let browserPromise: Promise<
    Awaited<ReturnType<typeof puppeteer.launch>>
  > | null = null

  function acquireBrowser() {
    if (!browserPromise) {
      const executablePath = findChrome()
      if (!executablePath) {
        throw new Error(
          "htmlStillVisualRenderer: no Chrome executable found. Set the CHROME_PATH env var " +
            "to a Chrome/Chromium binary."
        )
      }
      browserPromise = puppeteer.launch({
        executablePath,
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
        defaultViewport: {
          width: SCENE_VIEWPORT.width,
          height: SCENE_VIEWPORT.height,
          deviceScaleFactor: SCENE_VIEWPORT.dpr,
        },
      })
    }
    return browserPromise
  }

  return {
    async renderScene(item: SceneItem, brand: Brand): Promise<RenderedClip> {
      const outDir = mkdtempSync(join(tmpdir(), "showreel-scenes-"))
      const browser = await acquireBrowser()
      const clipPath = await recordScene(browser, item, brand, outDir)
      return { clipPath, durationMs: item.duration }
    },

    async dispose(): Promise<void> {
      const pending = browserPromise
      browserPromise = null
      if (pending) {
        await (await pending).close()
      }
    },
  }
}

/**
 * The shipped default instance, for direct import/reuse across several
 * `renderScene` calls made explicitly by a caller (e.g. via
 * `resolveVisualRenderer({ renderer: htmlStillVisualRenderer })`).
 * `resolveVisualRenderer()`'s own internal default does NOT reuse this
 * singleton — see the concurrency note above.
 */
export const htmlStillVisualRenderer: VisualRenderer = createHtmlStillVisualRenderer()

async function recordScene(
  browser: Awaited<ReturnType<typeof puppeteer.launch>>,
  item: SceneItem,
  brand: Brand,
  outDir: string
): Promise<string> {
  const page = await browser.newPage()
  try {
    const html = await renderSceneHtml(item, brand)
    await page.setContent(html, { waitUntil: "load" })
    return await captureScenePage(page, item, outDir)
  } finally {
    await page.close()
  }
}

async function captureScenePage(
  page: Awaited<ReturnType<Awaited<ReturnType<typeof puppeteer.launch>>["newPage"]>>,
  item: SceneItem,
  outDir: string
): Promise<string> {
  const stillPath = join(outDir, `${item.id}-still.png`)
  const png = await page.screenshot()
  writeFileSync(stillPath, png)

  const clipPath = join(outDir, `${item.id}.mp4`)
  await encodeStillToMp4(stillPath, item.duration, SCENE_FPS, clipPath)
  return clipPath
}

/**
 * Encode a single still image into an exact-duration mp4 — a scene is
 * static content, so there's no screencast to record; the declared
 * `durationMs` becomes the clip's real playback length directly.
 */
function encodeStillToMp4(
  stillPath: string,
  durationMs: number,
  fps: number,
  outPath: string
): Promise<void> {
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
        // even dimensions — a screenshot PNG's size may be odd, and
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
      else
        reject(
          new Error(`encodeStillToMp4: ffmpeg exited ${String(code)}: ${stderr.slice(-500)}`)
        )
    })
  })
}

/* -------------------------------------------------------------------- *
 * HTML rendering — a scene's `template` is a canvakit-core canva, resolved
 * via the `SceneTemplateRegistry` and rendered via `renderCanva` (the
 * design↔render bridge — see `../templates/render-canva.ts`).
 * -------------------------------------------------------------------- */

/**
 * Render a scene's `template` + `data` + `brand` to a full HTML page.
 * `fs` resolves `ws:` scene-template refs (a canva authored in the
 * workspace); defaults to a Node fs rooted at `process.cwd()`, same
 * default `resolveBrand` uses for `ws:`/`kit:` brand refs.
 */
export async function renderSceneHtml(
  item: SceneItem,
  brand: Brand,
  fs: FilesystemLike = createLocalFs(process.cwd())
): Promise<string> {
  const template = await resolveSceneTemplate(item.template, { fs })
  if (!template) {
    throw new Error(
      `renderSceneHtml: no scene template resolved for "${item.template}" ` +
        "(see prior console.warn for the reason). Register it via " +
        "SceneTemplateRegistry.register(), author it at the ws: path, or use a " +
        "known builtin (builtin:hero-split, builtin:cta-card, …)."
    )
  }
  return renderCanva(template, item.data, brand)
}
