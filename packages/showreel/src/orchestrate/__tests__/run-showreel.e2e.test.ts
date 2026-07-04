/**
 * Gated e2e smoke test for `runShowreel` — the full pipeline for real:
 * Chrome capture + scene rendering, ffmpeg CFR concat + ducked audio (no
 * ElevenLabs key needed since this config carries no narration — the music
 * bed falls back to ffmpeg's silent bed), and the deck PDF export. Skipped
 * (not failed) when Chrome or ffmpeg aren't resolvable, so CI without that
 * infra stays green.
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:http"
import type { Server } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import type { ShowreelConfig } from "../../core/index.js"
import { findChrome } from "../../browser/index.js"
import { runShowreel } from "../index.js"

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

const PAGE_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8" /></head>
  <body data-ready="true">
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

interface ThrowawayServer {
  url: string
  close: () => Promise<void>
}

function startServer(): Promise<ThrowawayServer> {
  return new Promise((resolvePromise, reject) => {
    const server: Server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" })
      res.end(PAGE_HTML)
    })
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      if (!address || typeof address === "string") {
        reject(new Error("startServer: could not determine the bound port"))
        return
      }
      resolvePromise({
        url: `http://127.0.0.1:${String(address.port)}`,
        close: () =>
          new Promise<void>((resolveClose, rejectClose) => {
            server.close(err => {
              if (err) rejectClose(err)
              else resolveClose()
            })
          }),
      })
    })
  })
}

function ffprobe(path: string, args: string[]): string {
  return execFileSync("ffprobe", ["-v", "error", ...args, path]).toString().trim()
}

const chrome = findChrome()
const ffmpegAvailable = hasFfmpeg()

describe.skipIf(!chrome || !ffmpegAvailable)("runShowreel (e2e)", () => {
  it("renders a real video (v+a) and a PDF deck against a throwaway HTTP page", async () => {
    const server = await startServer()
    const outDir = mkdtempSync(join(tmpdir(), "showreel-e2e-out-"))

    try {
      const config: ShowreelConfig = {
        target: {
          url: server.url,
          viewport: { width: 800, height: 600, dpr: 1 },
          chromePath: "env:CHROME_PATH",
          readyFlag: "body[data-ready=true]",
        },
        brand: { tokens: {} },
        timeline: [
          {
            kind: "scene",
            id: "intro",
            template: "hero-split",
            data: { title: "Showreel", subtitle: "e2e smoke" },
            duration: 500,
          },
          {
            kind: "capture",
            id: "demo",
            record: { fps: 30, maxDuration: 20000 },
            steps: [
              { action: "navigate", path: "" },
              { action: "click", selector: '[data-tid="send"]' },
              { action: "waitFor", selector: '[data-tid="answer-done"]', timeout: 15000 },
            ],
            screenshot: { at: ['[data-tid="answer-done"]'] },
          },
          {
            kind: "scene",
            id: "outro",
            template: "cta-card",
            data: { title: "Thanks for watching" },
            duration: 500,
          },
        ],
        voice: { provider: "elevenlabs", voiceId: "unused", model: "eleven_multilingual_v2" },
        music: { prompt: "ambient pitch bed", duckDb: -14, fade: 200 },
        output: { dir: outDir, video: "showreel.mp4", deck: "deck.pdf", res: "720p", seed: 42 },
      }

      const artifacts = await runShowreel(config)

      // ── video: real v+a streams, duration around the ~1400ms declared+measured total ──
      expect(existsSync(artifacts.videoPath)).toBe(true)
      expect(statSync(artifacts.videoPath).size).toBeGreaterThan(0)

      const codecTypes = ffprobe(artifacts.videoPath, [
        "-show_entries",
        "stream=codec_type",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
      ]).split("\n")
      expect(codecTypes).toContain("video")
      expect(codecTypes).toContain("audio")

      const durationMs =
        Number.parseFloat(
          ffprobe(artifacts.videoPath, [
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
          ])
        ) * 1000
      // Now asserted close to the master timeline's declared/measured total
      // (~1400ms: 500ms intro scene + ~400ms measured capture + 500ms
      // outro scene) — scenes are now exact-duration stills-to-mp4, and
      // assemble pads/trims every clip to its measured slot, so the
      // concatenated video length tracks the master timeline instead of
      // being paint-frame-count-dependent. Measured stable at ~1433-1467ms
      // across repeated local runs; a wide-ish band absorbs real waitFor
      // timing variance from the click/waitFor capture step.
      expect(durationMs).toBeGreaterThanOrEqual(1000)
      expect(durationMs).toBeLessThanOrEqual(2000)

      // ── deck: a genuine PDF (magic-byte check) ──
      expect(existsSync(artifacts.deckPath)).toBe(true)
      const deckBytes = readFileSync(artifacts.deckPath)
      expect(deckBytes.length).toBeGreaterThan(0)
      expect(deckBytes.subarray(0, 4).toString("latin1")).toBe("%PDF")
    } finally {
      await server.close()
    }
  }, 90000)
})
