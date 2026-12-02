/**
 * Self-contained smoke test for the browser stage — no naia, no server.
 *
 * Writes a tiny HTML page to a temp file, drives it with `runCapture` over
 * file://, and asserts a real screencast mp4 + screenshot + measured
 * duration were produced. Skipped (not failed) when no Chrome is resolvable
 * so CI without a browser stays green; it runs for real wherever Chrome is
 * installed.
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { describe, expect, it } from "vitest"

import type { CaptureItem, Target } from "../../core/index.js"
import { findChrome, runCapture } from "../index.js"

const chrome = findChrome()

// The capture also transcodes through ffmpeg/ffprobe: skip when either is absent.
function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}
const ffmpegAvailable = hasFfmpeg()

const PAGE_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8" /></head>
  <body data-ready="true">
    <input data-tid="input" />
    <button
      data-tid="send"
      onclick="setTimeout(function () {
        var d = document.createElement('div');
        d.setAttribute('data-tid', 'answer-done');
        d.textContent = 'done';
        document.body.appendChild(d);
      }, 400)"
    >
      send
    </button>
  </body>
</html>`

describe.skipIf(!chrome || !ffmpegAvailable)("runCapture (smoke)", () => {
  it("captures a real screencast, screenshot, and measured duration", async () => {
    const dir = mkdtempSync(join(tmpdir(), "showreel-smoke-"))
    const file = join(dir, "page.html")
    writeFileSync(file, PAGE_HTML)
    const url = pathToFileURL(file).href

    const target: Target = {
      url,
      viewport: { width: 800, height: 600, dpr: 1 },
      chromePath: "env:CHROME_PATH",
      readyFlag: 'body[data-ready="true"]',
    }

    const item: CaptureItem = {
      kind: "capture",
      id: "smoke",
      record: { fps: 30, maxDuration: 20000 },
      steps: [
        { action: "navigate", path: "" },
        { action: "type", selector: '[data-tid="input"]', text: "hi", delay: 0 },
        { action: "click", selector: '[data-tid="send"]' },
        { action: "waitFor", selector: '[data-tid="answer-done"]', timeout: 15000 },
      ],
      screenshot: { at: ['[data-tid="answer-done"]'] },
    }

    const startOffsetMs = 1000
    const result = await runCapture(target, [item], startOffsetMs)

    // measured timeline — one item, real duration >= the ~400ms delay
    expect(result.timeline).toHaveLength(1)
    const measured = result.timeline[0]
    if (!measured) throw new Error("expected one measured timeline item")
    expect(measured.id).toBe("smoke")
    expect(measured.kind).toBe("capture")
    expect(measured.startMs).toBeGreaterThanOrEqual(startOffsetMs)
    expect(measured.endMs).toBeGreaterThan(measured.startMs)
    expect(measured.endMs - measured.startMs).toBeGreaterThanOrEqual(350)

    // screenshot still exists on disk
    expect(result.screenshots).toHaveLength(1)
    const shot = result.screenshots[0]
    if (!shot) throw new Error("expected one screenshot")
    expect(existsSync(shot)).toBe(true)
    expect(statSync(shot).size).toBeGreaterThan(0)

    // screencast mp4 exists and is non-empty
    expect(existsSync(result.screencastPath)).toBe(true)
    expect(statSync(result.screencastPath).size).toBeGreaterThan(0)
  }, 60000)
})
