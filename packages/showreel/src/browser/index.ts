/**
 * @canvakit/showreel — browser stage.
 *
 * Drives the live target app with puppeteer-core: runs the scripted
 * capture steps, records frames via CDP `Page.startScreencast`, and
 * returns the *measured* timing for each capture item.
 *
 * The returned `MeasuredTimeline` slice is the contract the rest of the
 * pipeline builds on — durations here are real (a capture lasts until its
 * `waitFor` resolves), never assumed. The screencast is written as a raw
 * (variable-rate) mp4; CFR rescaling against the measured durations is the
 * assembly stage's job.
 */

import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { performance } from "node:perf_hooks"

import puppeteer from "puppeteer-core"

import type {
  CaptureItem,
  MeasuredTimeline,
  MeasuredTimelineItem,
  Target,
} from "../core/index.js"

export interface CaptureResult {
  /** measured timing for the captured items, in master-timeline ms */
  timeline: MeasuredTimeline
  /** absolute paths to screenshot stills keyed to `screenshot.at` */
  screenshots: string[]
  /** absolute path to the raw screen-recording (frames → mp4) */
  screencastPath: string
}

/**
 * Resolve a Chrome/Chromium executable. Accepts an absolute path, an
 * `env:VAR` reference, or falls back to the puppeteer cache / the system
 * Google Chrome. Returns `null` when nothing is found (callers decide
 * whether that's fatal or a skip).
 */
export function findChrome(spec: string = "env:CHROME_PATH"): string | null {
  let candidate = spec
  if (candidate.startsWith("env:")) {
    candidate = process.env[candidate.slice(4)] ?? ""
  }
  if (candidate && existsSync(candidate)) return candidate

  const fallbacks: string[] = [
    ...cachedPuppeteerChrome(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ]
  for (const path of fallbacks) {
    if (existsSync(path)) return path
  }
  return null
}

/** Discover Chrome-for-Testing binaries under ~/.cache/puppeteer/chrome. */
function cachedPuppeteerChrome(): string[] {
  const root = join(homedir(), ".cache", "puppeteer", "chrome")
  if (!existsSync(root)) return []
  const out: string[] = []
  for (const dir of readdirSync(root)) {
    // e.g. mac_arm-149.0.7827.22/chrome-mac-arm64/...
    for (const inner of [
      join(
        root,
        dir,
        "chrome-mac-arm64",
        "Google Chrome for Testing.app",
        "Contents",
        "MacOS",
        "Google Chrome for Testing",
      ),
      join(
        root,
        dir,
        "chrome-mac-x64",
        "Google Chrome for Testing.app",
        "Contents",
        "MacOS",
        "Google Chrome for Testing",
      ),
      join(root, dir, "chrome-linux64", "chrome"),
    ]) {
      if (existsSync(inner)) out.push(inner)
    }
  }
  return out
}

/**
 * Launch Chrome, run each capture item's steps against `target`, record
 * the screencast, and measure real start/end offsets on the master
 * timeline (rooted at `startOffsetMs`).
 *
 * KNOWN LIMITATION (deliberately not solved here): when `scene` items are
 * interleaved between captures on the master montage, re-basing capture
 * offsets around the scenes' declared durations is the *core orchestrator's*
 * responsibility (a later link). `runCapture` treats its `items` as a
 * contiguous block starting at `startOffsetMs`.
 */
export async function runCapture(
  target: Target,
  items: CaptureItem[],
  startOffsetMs: number,
): Promise<CaptureResult> {
  const executablePath = findChrome(target.chromePath)
  if (!executablePath) {
    throw new Error(
      "runCapture: no Chrome executable found. Set target.chromePath or " +
        "the CHROME_PATH env var to a Chrome/Chromium binary.",
    )
  }

  const outDir = mkdtempSync(join(tmpdir(), "showreel-"))
  const screencastPath = join(outDir, "capture.mp4")
  // A single screencast spans every item; encode at the first item's fps
  // (assembly rescales to a uniform CFR against measured durations anyway).
  const fps = items[0]?.record.fps ?? 30

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
    defaultViewport: {
      width: target.viewport.width,
      height: target.viewport.height,
      deviceScaleFactor: target.viewport.dpr,
    },
  })

  try {
    const page = await browser.newPage()
    await page.goto(target.url, { waitUntil: "load" })
    // Readiness gate — never start a capture against a half-mounted DOM.
    await page.waitForSelector(target.readyFlag, { timeout: 15000 })

    // ── screencast ──────────────────────────────────────────────
    const client = await page.createCDPSession()
    const frames: Buffer[] = []
    client.on("Page.screencastFrame", event => {
      frames.push(Buffer.from(event.data, "base64"))
      void client
        .send("Page.screencastFrameAck", { sessionId: event.sessionId })
        .catch(() => {
          /* frame acks racing a stop are safe to drop */
        })
    })
    await client.send("Page.startScreencast", {
      format: "jpeg",
      quality: 80,
      everyNthFrame: 1,
    })

    const origin = performance.now()
    const toMaster = (t: number): number =>
      Math.round(startOffsetMs + (t - origin))

    const timeline: MeasuredTimelineItem[] = []
    const screenshots: string[] = []

    // ── scripted steps, per item, in montage order ──────────────
    for (const item of items) {
      const itemStart = performance.now()
      // endMs is defined as "when the last waitFor resolves"; seed it with
      // the item start so an item with no waitFor still yields end >= start.
      let lastWaitEnd = itemStart
      const deadline = itemStart + item.record.maxDuration
      const shotSelectors = new Set(item.screenshot?.at ?? [])

      for (const step of item.steps) {
        if (performance.now() > deadline) {
          throw new Error(
            `runCapture: capture "${item.id}" exceeded maxDuration ` +
              `${item.record.maxDuration}ms before completing its steps.`,
          )
        }
        switch (step.action) {
          case "navigate":
            await page.goto(target.url + step.path, { waitUntil: "load" })
            break
          case "type":
            await page.type(step.selector, step.text, { delay: step.delay })
            break
          case "click":
            await page.click(step.selector)
            break
          case "waitFor": {
            const budget = Math.max(
              1,
              Math.min(step.timeout, deadline - performance.now()),
            )
            await page.waitForSelector(step.selector, { timeout: budget })
            lastWaitEnd = performance.now()
            if (shotSelectors.has(step.selector)) {
              const shot = join(outDir, `${item.id}-${screenshots.length}.png`)
              const png = await page.screenshot()
              writeFileSync(shot, png)
              screenshots.push(shot)
            }
            break
          }
        }
      }

      timeline.push({
        id: item.id,
        kind: "capture",
        startMs: toMaster(itemStart),
        endMs: toMaster(lastWaitEnd),
      })
    }

    await client.send("Page.stopScreencast")
    await encodeFramesToMp4(frames, fps, screencastPath)

    return { timeline, screenshots, screencastPath }
  } finally {
    await browser.close()
  }
}

/**
 * Encode buffered JPEG screencast frames into a raw mp4 via ffmpeg.
 * The frames are variable-rate (screencast emits on paint); we tag them at
 * `fps` and let the assembly stage rescale to a uniform CFR against the
 * measured per-item durations. Throws if no frames were captured.
 */
export function encodeFramesToMp4(
  frames: Buffer[],
  fps: number,
  outPath: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (frames.length === 0) {
      reject(new Error("encodeFramesToMp4: no frames captured"))
      return
    }
    const ff = spawn(
      "ffmpeg",
      [
        "-y",
        "-f",
        "image2pipe",
        "-framerate",
        String(fps),
        "-i",
        "-",
        "-pix_fmt",
        "yuv420p",
        // even dimensions — yuv420p requires width/height divisible by 2
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        outPath,
      ],
      { stdio: ["pipe", "ignore", "pipe"] },
    )
    let stderr = ""
    ff.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    ff.on("error", reject)
    ff.on("close", code => {
      if (code === 0) resolve()
      else
        reject(
          new Error(
            `encodeFramesToMp4: ffmpeg exited ${String(code)}: ` +
              stderr.slice(-500),
          ),
        )
    })
    for (const frame of frames) ff.stdin.write(frame)
    ff.stdin.end()
  })
}
