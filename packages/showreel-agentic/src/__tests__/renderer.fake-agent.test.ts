/**
 * Loop test for `agenticVisualRenderer` — injects a FAKE `SceneAgent` (no
 * daemon, no LLM, no credits) that writes a stub mp4 via a tiny ffmpeg
 * color-source, and asserts the renderer's contract holds end-to-end.
 */

import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import type { Brand, SceneItem } from "@canvakit/showreel"

import { agenticVisualRenderer } from "../renderer.js"
import type { SceneAgent, SceneAgentResult } from "../agent.js"
import type { SceneBrief } from "../brief.js"

function writeStubClip(outPath: string, durationMs: number): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const ff = spawn(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `color=c=blue:s=64x64:d=${String(durationMs / 1000)}`,
        "-pix_fmt",
        "yuv420p",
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
      else reject(new Error(`writeStubClip: ffmpeg exited ${String(code)}: ${stderr.slice(-500)}`))
    })
  })
}

class FakeSceneAgent implements SceneAgent {
  calls: SceneBrief[] = []

  async run(brief: SceneBrief): Promise<SceneAgentResult> {
    this.calls.push(brief)
    await writeStubClip(brief.outPath, brief.durationMs)
    return { sessionId: "fake-session-1" }
  }
}

describe("agenticVisualRenderer (fake agent loop)", () => {
  let baseDir: string

  afterEach(() => {
    if (baseDir) rmSync(baseDir, { recursive: true, force: true })
  })

  it("drives the injected SceneAgent once and returns the clip it produced", async () => {
    baseDir = mkdtempSync(join(tmpdir(), "showreel-agentic-test-"))
    const fake = new FakeSceneAgent()
    const renderer = agenticVisualRenderer({ agent: fake, baseDir })

    const brand: Brand = { tokens: { accent: "#5B8CFF" } }
    const item: SceneItem = {
      kind: "scene",
      id: "intro",
      template: "hero-split",
      data: { title: "Naia" },
      duration: 1500,
    }

    const clip = await renderer.renderScene(item, brand)

    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]?.item).toBe(item)
    expect(fake.calls[0]?.brand).toBe(brand)
    expect(fake.calls[0]?.durationMs).toBe(1500)

    expect(existsSync(clip.clipPath)).toBe(true)
    expect(clip.durationMs).toBe(1500)
  })

  it("throws SceneAgentNoClipError when the agent never writes the clip", async () => {
    baseDir = mkdtempSync(join(tmpdir(), "showreel-agentic-test-"))
    const silentAgent: SceneAgent = {
      async run(): Promise<SceneAgentResult> {
        return { sessionId: "fake-session-silent" }
      },
    }
    const renderer = agenticVisualRenderer({ agent: silentAgent, baseDir })

    const brand: Brand = { tokens: {} }
    const item: SceneItem = {
      kind: "scene",
      id: "silent",
      template: "hero-split",
      data: {},
      duration: 1000,
    }

    await expect(renderer.renderScene(item, brand)).rejects.toThrow(/finished but produced no clip/)
  })

  it("surfaces a present result.json self-report via console.log", async () => {
    baseDir = mkdtempSync(join(tmpdir(), "showreel-agentic-test-"))
    const reportingAgent: SceneAgent = {
      async run(brief: SceneBrief): Promise<SceneAgentResult> {
        await writeStubClip(brief.outPath, brief.durationMs)
        writeFileSync(
          brief.resultPath,
          JSON.stringify({
            rounds: 2,
            defectsFixed: ["removed redundant brandmark"],
            selfScore: 8,
            notes: "clean composition, brand concept lands",
          })
        )
        return { sessionId: "fake-session-reporting" }
      },
    }
    const renderer = agenticVisualRenderer({ agent: reportingAgent, baseDir })

    const brand: Brand = { tokens: {} }
    const item: SceneItem = {
      kind: "scene",
      id: "reporting",
      template: "hero-split",
      data: {},
      duration: 1000,
    }

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined)
    try {
      await renderer.renderScene(item, brand)
      const logged = logSpy.mock.calls.map(call => call.join(" ")).join("\n")
      expect(logged).toContain('scene "reporting" self-report')
      expect(logged).toContain("rounds=2")
      expect(logged).toContain("selfScore=8/10")
      expect(logged).toContain("clean composition, brand concept lands")
    } finally {
      logSpy.mockRestore()
    }
  })

  it("warns when result.json reports fontsEmbedded: false", async () => {
    baseDir = mkdtempSync(join(tmpdir(), "showreel-agentic-test-"))
    const remoteFontAgent: SceneAgent = {
      async run(brief: SceneBrief): Promise<SceneAgentResult> {
        await writeStubClip(brief.outPath, brief.durationMs)
        writeFileSync(
          brief.resultPath,
          JSON.stringify({
            rounds: 1,
            defectsFixed: [],
            selfScore: 6,
            notes: "shipped with a remote Google Font",
            fontsEmbedded: false,
          })
        )
        return { sessionId: "fake-session-remote-font" }
      },
    }
    const renderer = agenticVisualRenderer({ agent: remoteFontAgent, baseDir })

    const brand: Brand = { tokens: {} }
    const item: SceneItem = {
      kind: "scene",
      id: "remote-font",
      template: "hero-split",
      data: {},
      duration: 1000,
    }

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
      await renderer.renderScene(item, brand)
      const warned = warnSpy.mock.calls.map(call => call.join(" ")).join("\n")
      expect(warned).toContain('scene "remote-font" shipped remote fonts')
    } finally {
      warnSpy.mockRestore()
    }
  })

  it("does not warn when result.json reports fontsEmbedded: true", async () => {
    baseDir = mkdtempSync(join(tmpdir(), "showreel-agentic-test-"))
    const embeddedFontAgent: SceneAgent = {
      async run(brief: SceneBrief): Promise<SceneAgentResult> {
        await writeStubClip(brief.outPath, brief.durationMs)
        writeFileSync(
          brief.resultPath,
          JSON.stringify({
            rounds: 1,
            defectsFixed: [],
            selfScore: 9,
            notes: "clean, all fonts embedded",
            fontsEmbedded: true,
          })
        )
        return { sessionId: "fake-session-embedded-font" }
      },
    }
    const renderer = agenticVisualRenderer({ agent: embeddedFontAgent, baseDir })

    const brand: Brand = { tokens: {} }
    const item: SceneItem = {
      kind: "scene",
      id: "embedded-font",
      template: "hero-split",
      data: {},
      duration: 1000,
    }

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
      await renderer.renderScene(item, brand)
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it("does not warn when fontsEmbedded is absent (older agent, non-fatal)", async () => {
    baseDir = mkdtempSync(join(tmpdir(), "showreel-agentic-test-"))
    const legacyAgent: SceneAgent = {
      async run(brief: SceneBrief): Promise<SceneAgentResult> {
        await writeStubClip(brief.outPath, brief.durationMs)
        writeFileSync(
          brief.resultPath,
          JSON.stringify({
            rounds: 1,
            defectsFixed: [],
            selfScore: 7,
            notes: "predates the fontsEmbedded field",
          })
        )
        return { sessionId: "fake-session-legacy" }
      },
    }
    const renderer = agenticVisualRenderer({ agent: legacyAgent, baseDir })

    const brand: Brand = { tokens: {} }
    const item: SceneItem = {
      kind: "scene",
      id: "legacy",
      template: "hero-split",
      data: {},
      duration: 1000,
    }

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
      await renderer.renderScene(item, brand)
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it("does not fail the render when result.json is absent", async () => {
    baseDir = mkdtempSync(join(tmpdir(), "showreel-agentic-test-"))
    const fake = new FakeSceneAgent()
    const renderer = agenticVisualRenderer({ agent: fake, baseDir })

    const brand: Brand = { tokens: {} }
    const item: SceneItem = {
      kind: "scene",
      id: "no-report",
      template: "hero-split",
      data: {},
      duration: 1000,
    }

    const clip = await renderer.renderScene(item, brand)
    expect(existsSync(clip.clipPath)).toBe(true)
    expect(existsSync(join(dirname(clip.clipPath), "result.json"))).toBe(false)
  })
})
