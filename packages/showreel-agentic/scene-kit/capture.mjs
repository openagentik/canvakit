#!/usr/bin/env node
/**
 * scene-kit/capture.mjs — reusable Chrome screenshot helper for scene-agents.
 *
 * Usage:
 *   node capture.mjs <html-file> <out-dir> [times-ms-csv]
 *
 * Loads <html-file> in headless Chrome at 1920x1080 (@2x), then for each
 * value in the comma-separated times-ms-csv (default "0,800,1800" —
 * entrance/hold/close) waits until that many ms have elapsed since page
 * load and writes a PNG to <out-dir>/frame-<ms>ms.png. Look at each one —
 * don't judge your scene from the HTML source.
 *
 * Chrome resolution order (matches the proven recipe — no per-scene
 * rediscovery): $CHROME_PATH, then the two paths below.
 */
import { existsSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

import puppeteer from "puppeteer-core"

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  join(homedir(), ".cache/puppeteer/chrome"),
].filter(candidate => typeof candidate === "string" && candidate.length > 0)

function resolveChromePath() {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(
    `capture.mjs: no Chrome executable found — tried: ${CHROME_CANDIDATES.join(", ")}. Set CHROME_PATH.`
  )
}

function sleep(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

async function main() {
  const [, , htmlFileArg, outDirArg, timesArg] = process.argv
  if (!htmlFileArg || !outDirArg) {
    console.error("usage: node capture.mjs <html-file> <out-dir> [times-ms-csv]")
    process.exitCode = 1
    return
  }

  const htmlFile = resolve(htmlFileArg)
  const outDir = resolve(outDirArg)
  const times = (timesArg ?? "0,800,1800")
    .split(",")
    .map(part => Number.parseInt(part.trim(), 10))
    .filter(Number.isFinite)
    .sort((a, b) => a - b)

  mkdirSync(outDir, { recursive: true })

  const browser = await puppeteer.launch({
    executablePath: resolveChromePath(),
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
    defaultViewport: { width: 1920, height: 1080, deviceScaleFactor: 2 },
  })

  try {
    const page = await browser.newPage()
    await page.goto(pathToFileURL(htmlFile).href, { waitUntil: "load" })

    let elapsedMs = 0
    for (const targetMs of times) {
      const deltaMs = targetMs - elapsedMs
      if (deltaMs > 0) await sleep(deltaMs)
      elapsedMs = targetMs

      const framePath = join(outDir, `frame-${String(targetMs)}ms.png`)
      await page.screenshot({ path: framePath })
      console.log(framePath)
    }
  } finally {
    await browser.close()
  }
}

main().catch(err => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err))
  process.exitCode = 1
})
