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

import type { Brand, SceneItem } from "../core/index.js"
import { findChrome } from "../browser/index.js"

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
  return opts.renderer ?? createHtmlStillVisualRenderer()
}

const DEFAULT_ACCENT = "#5B8CFF"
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
    await page.setContent(renderSceneHtml(item, brand), { waitUntil: "load" })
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
 * HTML rendering — minimal hand-rolled templates (designkit has no
 * html-template renderer; it's a token registry). Wire a real
 * @canvakit/designkit template registry here later.
 * -------------------------------------------------------------------- */

type SceneTemplateRenderer = (item: SceneItem, brand: Brand) => string

const SCENE_TEMPLATES: Record<string, SceneTemplateRenderer> = {
  "hero-split": renderHeroSplit,
  "cta-card": renderCtaCard,
}

/** Render a scene's `template` + `data` + `brand.tokens` to a full HTML page. */
export function renderSceneHtml(item: SceneItem, brand: Brand): string {
  const renderer = SCENE_TEMPLATES[item.template]
  if (!renderer) {
    throw new Error(
      `renderSceneHtml: unknown template "${item.template}" — supported: ` +
        `${Object.keys(SCENE_TEMPLATES).join(", ")}. The full @canvakit/designkit ` +
        "template registry is a follow-up; only the templates used by " +
        "showreel.config.example.jsonc are wired here."
    )
  }
  return renderer(item, brand)
}

function renderHeroSplit(item: SceneItem, brand: Brand): string {
  const accent = brand.tokens.accent ?? DEFAULT_ACCENT
  const title = escapeHtml(textField(item.data, "title"))
  const subtitle = escapeHtml(textField(item.data, "subtitle"))
  return scenePage(
    `<div class="hero-split">
      <div class="hero-split__panel hero-split__panel--accent"><h1>${title}</h1></div>
      <div class="hero-split__panel hero-split__panel--dark"><p>${subtitle}</p></div>
    </div>`,
    `
      .hero-split { display: flex; width: 100%; height: 100%; }
      .hero-split__panel { flex: 1; display: flex; align-items: center; justify-content: center; padding: 4vw; }
      .hero-split__panel--accent { background: ${accent}; color: #ffffff; }
      .hero-split__panel--dark { background: #0a0a0f; color: #e6e6f0; }
      .hero-split h1 { font-size: 4vw; font-weight: 700; margin: 0; }
      .hero-split p { font-size: 2vw; margin: 0; }
    `,
    brand
  )
}

function renderCtaCard(item: SceneItem, brand: Brand): string {
  const accent = brand.tokens.accent ?? DEFAULT_ACCENT
  const title = escapeHtml(textField(item.data, "title"))
  const cta = escapeHtml(textField(item.data, "cta"))
  return scenePage(
    `<div class="cta-card">
      <div class="cta-card__box">
        <h1>${title}</h1>
        ${cta ? `<div class="cta-card__cta">${cta}</div>` : ""}
      </div>
    </div>`,
    `
      .cta-card { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #0a0a0f; }
      .cta-card__box { text-align: center; color: #ffffff; }
      .cta-card h1 { font-size: 5vw; font-weight: 700; margin: 0 0 1.5vw; }
      .cta-card__cta { display: inline-block; padding: 1vw 3vw; border-radius: 999px; background: ${accent}; font-size: 2vw; font-weight: 600; }
    `,
    brand
  )
}

function scenePage(bodyHtml: string, extraCss: string, brand?: Brand): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    ${renderFontsHead(brand?.fonts)}
    <style>
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        width: 100vw;
        height: 100vh;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      ${extraCss}
    </style>
  </head>
  <body>${bodyHtml}</body>
</html>`
}

/** Map a font-file extension to its `@font-face` `format()` hint. Unknown
 *  extensions return `null` — the face is emitted as a `<link>` instead
 *  (it's presumably a stylesheet URL, e.g. Google Fonts' `css2` endpoint). */
function fontFaceFormat(href: string): string | null {
  const clean = href.split(/[?#]/)[0] ?? href
  const ext = clean.slice(clean.lastIndexOf(".") + 1).toLowerCase()
  switch (ext) {
    case "woff2":
      return "woff2"
    case "woff":
      return "woff"
    case "ttf":
      return "truetype"
    case "otf":
      return "opentype"
    default:
      return null
  }
}

/**
 * Render `brand.fonts` into `<head>` markup — parity with
 * `@canvakit/designkit`'s font handling: a face whose `href` is a `data:`
 * URI or points at a real font file becomes an inlined `@font-face`; a
 * face whose `href` points at a stylesheet (e.g. a Google Fonts URL — no
 * recognised font extension) becomes a `<link rel="stylesheet">`. A face
 * with no `href` at all is skipped — nothing to link, and the family name
 * alone doesn't make it renderable. Absent `brand.fonts`, this renders
 * nothing (unchanged behaviour).
 */
function renderFontsHead(fonts: Brand["fonts"]): string {
  if (!fonts || fonts.length === 0) return ""
  const faceBlocks: string[] = []
  const linkTags: string[] = []
  for (const font of fonts) {
    if (!font.href) continue
    const isDataUri = font.href.startsWith("data:")
    const format = isDataUri ? null : fontFaceFormat(font.href)
    if (!isDataUri && !format) {
      linkTags.push(`<link rel="stylesheet" href="${escapeHtml(font.href)}">`)
      continue
    }
    const urlLiteral = `url('${cssEscape(font.href)}')`
    const src = format ? `${urlLiteral} format('${format}')` : urlLiteral
    const family = cssEscape(font.family)
    const weights = font.weights && font.weights.length > 0 ? font.weights : [400]
    for (const weight of weights) {
      faceBlocks.push(
        `@font-face { font-family: '${family}'; font-weight: ${weight}; ` +
          `font-style: normal; font-display: swap; src: ${src}; }`
      )
    }
  }
  const styleBlock = faceBlocks.length > 0 ? `<style>${faceBlocks.join("\n")}</style>` : ""
  return [...linkTags, styleBlock].filter(Boolean).join("\n    ")
}

function textField(data: Record<string, unknown>, key: string, fallback = ""): string {
  const value = data[key]
  return typeof value === "string" ? value : fallback
}

/**
 * Escape a value for safe interpolation inside a single-quoted CSS string
 * (font family or `url('…')`). Backslash-escapes the quote and backslash and
 * hex-escapes angle brackets + newlines so the value can never terminate the
 * enclosing `<style>` element (`</style>`) or break out of the CSS string —
 * unlike `escapeHtml`, which would corrupt legitimate `data:` font URIs.
 */
function cssEscape(value: string): string {
  return value.replace(/[\\'\n\r<>]/g, ch => {
    switch (ch) {
      case "\\":
        return "\\\\"
      case "'":
        return "\\'"
      case "\n":
        return "\\A "
      case "\r":
        return "\\D "
      case "<":
        return "\\3C "
      default:
        return "\\3E "
    }
  })
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}
