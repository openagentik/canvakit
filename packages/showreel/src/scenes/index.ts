/**
 * @canvakit/showreel — scenes stage.
 *
 * Renders promo motion-graphics scenes: each `scene` item's template is
 * rendered to a self-contained HTML/CSS page (brand tokens injected), then
 * captured as a single screenshot and encoded to an exact-duration mp4 via
 * ffmpeg. A scene lasts its declared `duration` — so its measured slice is
 * deterministic (no waitFor, no measurement, no screencast — the content is
 * static, so there's nothing to record frame-by-frame).
 *
 * `renderSceneHtml` is a minimal, hand-rolled template set covering the
 * templates used by `showreel.config.example.jsonc` (`hero-split`,
 * `cta-card`). @canvakit/designkit is a token registry, not a template
 * renderer, so wiring a real designkit template registry here is a
 * follow-up — this keeps the scenes stage unblocked in the meantime.
 */

import { spawn } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import puppeteer from "puppeteer-core"

import type { Brand, MeasuredTimeline, MeasuredTimelineItem, SceneItem } from "../core/index.js"
import { findChrome } from "../browser/index.js"

export interface SceneResult {
  /** measured timing for the rendered scenes, in master-timeline ms */
  timeline: MeasuredTimeline
  /** absolute paths to the rendered scene clips (mp4), montage order */
  clipPaths: string[]
}

const DEFAULT_ACCENT = "#5B8CFF"
const SCENE_VIEWPORT = { width: 1920, height: 1080, dpr: 2 }
const SCENE_FPS = 30

/**
 * Render + record each scene item, recording each for exactly its declared
 * `duration` via headless Chrome. Durations are deterministic — the
 * timeline accumulates from `startOffsetMs` using the declared durations,
 * never a measurement.
 */
export async function renderScenes(
  items: SceneItem[],
  brand: Brand,
  startOffsetMs: number
): Promise<SceneResult> {
  const executablePath = findChrome()
  if (!executablePath) {
    throw new Error(
      "renderScenes: no Chrome executable found. Set the CHROME_PATH env var " +
        "to a Chrome/Chromium binary."
    )
  }

  const outDir = mkdtempSync(join(tmpdir(), "showreel-scenes-"))

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
    defaultViewport: {
      width: SCENE_VIEWPORT.width,
      height: SCENE_VIEWPORT.height,
      deviceScaleFactor: SCENE_VIEWPORT.dpr,
    },
  })

  try {
    const timeline: MeasuredTimelineItem[] = []
    const clipPaths: string[] = []
    let cursorMs = startOffsetMs

    for (const item of items) {
      const clipPath = await recordScene(browser, item, brand, outDir)
      clipPaths.push(clipPath)

      const startMs = cursorMs
      const endMs = startMs + item.duration
      timeline.push({ id: item.id, kind: "scene", startMs, endMs })
      cursorMs = endMs
    }

    return { timeline, clipPaths }
  } finally {
    await browser.close()
  }
}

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
    `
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
    `
  )
}

function scenePage(bodyHtml: string, extraCss: string): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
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

function textField(data: Record<string, unknown>, key: string, fallback = ""): string {
  const value = data[key]
  return typeof value === "string" ? value : fallback
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}
