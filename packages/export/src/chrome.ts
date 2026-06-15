/**
 * localChromeRenderer — the {@link ChromeRenderer} seam backed by the system
 * Chrome/Chromium, headless. It writes the HTML to a temp file and drives Chrome
 * via the same CLI flags the `print` skill proved (`--headless=new
 * --print-to-pdf` / `--screenshot`), so pagination obeys the document's print CSS
 * (`break-before:page` / `break-inside:avoid`). Zero npm deps — it shells out to
 * a browser already on the machine. For environments without one (a lean
 * container), inject a bundled-chromium renderer instead.
 */

import { execFile, execFileSync } from "node:child_process"
import { promisify } from "node:util"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { ChromeRenderer, PageOptions } from "./types.js"

const pexec = promisify(execFile)

/** Candidate Chrome/Chromium binaries, in preference order. An env override
 *  (CANVAKIT_CHROME / CHROME_PATH / PUPPETEER_EXECUTABLE_PATH) wins — that's how
 *  a container points at its bundled chromium without a code change. */
const CANDIDATES: readonly string[] = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "chrome",
]

function onPath(cmd: string): boolean {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [cmd], {
      stdio: "ignore",
    })
    return true
  } catch {
    return false
  }
}

/** Resolve a usable Chrome binary, or throw a clear, actionable error. */
export function findChrome(): string {
  const override =
    process.env.CANVAKIT_CHROME ??
    process.env.CHROME_PATH ??
    process.env.PUPPETEER_EXECUTABLE_PATH
  if (override) {
    if (existsSync(override)) return override
    throw new Error(
      `CANVAKIT_CHROME/CHROME_PATH points at "${override}" but it does not exist`
    )
  }
  for (const c of CANDIDATES) {
    if (c.startsWith("/") || c.includes(":\\")) {
      if (existsSync(c)) return c
    } else if (onPath(c)) {
      return c
    }
  }
  throw new Error(
    "no Chrome/Chromium found for PDF/PNG export — install Chrome, or set " +
      "CANVAKIT_CHROME to a binary (or inject a ChromeRenderer)"
  )
}

const baseFlags = (waitMs: number): string[] => [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  "--no-sandbox",
  `--virtual-time-budget=${waitMs}`,
]

/** Run Chrome over a temp HTML file, producing an output file the callback
 *  names; returns the output bytes. Cleans the temp dir unconditionally. */
async function withChromeOutput(
  chrome: string,
  html: string,
  outName: string,
  flagsFor: (htmlUrl: string, outPath: string) => string[]
): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), "canvakit-export-"))
  try {
    const htmlPath = join(dir, "input.html")
    const outPath = join(dir, outName)
    writeFileSync(htmlPath, html, "utf8")
    await pexec(chrome, flagsFor(`file://${htmlPath}`, outPath), {
      timeout: 60_000,
      maxBuffer: 1 << 26,
    })
    if (!existsSync(outPath)) {
      throw new Error(`Chrome produced no ${outName}`)
    }
    return readFileSync(outPath)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The system-Chrome renderer. `chrome` is auto-discovered unless given. */
export function localChromeRenderer(chrome?: string): ChromeRenderer {
  const bin = (): string => chrome ?? findChrome()
  return {
    async toPdf(html: string, page: PageOptions = {}): Promise<Buffer> {
      const wait = page.waitMs ?? 1200
      // Backgrounds aren't a flag in new-headless — the document controls them
      // via CSS `print-color-adjust: exact` (the report themes already set it).
      return withChromeOutput(bin(), html, "out.pdf", (url, out) =>
        [
          ...baseFlags(wait),
          "--no-pdf-header-footer",
          page.landscape ? "--landscape" : null,
          page.scale ? `--force-device-scale-factor=${page.scale}` : null,
          `--print-to-pdf=${out}`,
          url,
        ].filter((f): f is string => f !== null)
      )
    },
    async toPng(html: string, page: PageOptions = {}): Promise<Buffer> {
      const wait = page.waitMs ?? 1200
      return withChromeOutput(bin(), html, "out.png", (url, out) => [
        ...baseFlags(wait),
        `--force-device-scale-factor=${page.scale ?? 2}`,
        `--screenshot=${out}`,
        url,
      ])
    },
  }
}
