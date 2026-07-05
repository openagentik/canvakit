import { existsSync } from "node:fs"

import { describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "@canvakit/showreel"

import { buildBrief } from "../brief.js"
import { resolveSceneKitDir } from "../scene-kit.js"

const brand: Brand = { preset: "naia", tokens: { accent: "#5B8CFF" } }

const item: SceneItem = {
  kind: "scene",
  id: "intro",
  template: "hero-split",
  data: { title: "Naia", subtitle: "Relational AI" },
  duration: 2500,
}

describe("resolveSceneKitDir", () => {
  it("points at the scene-kit directory shipped with the package", () => {
    const dir = resolveSceneKitDir()
    expect(existsSync(dir)).toBe(true)
    expect(existsSync(`${dir}/SKILL.md`)).toBe(true)
    expect(existsSync(`${dir}/capture.mjs`)).toBe(true)
    expect(existsSync(`${dir}/encode.md`)).toBe(true)
  })
})

describe("buildBrief", () => {
  it("carries the brand, duration, and outPath/workdir through untouched", () => {
    const brief = buildBrief(item, brand, {
      outPath: "/tmp/scene-intro/intro.mp4",
      workdir: "/tmp/scene-intro",
      maxRounds: 3,
    })

    expect(brief.outPath).toBe("/tmp/scene-intro/intro.mp4")
    expect(brief.workdir).toBe("/tmp/scene-intro")
    expect(brief.durationMs).toBe(2500)
    expect(brief.item).toBe(item)
    expect(brief.brand).toBe(brand)
    expect(brief.maxRounds).toBe(3)
  })

  it("derives resultPath as result.json next to outPath", () => {
    const brief = buildBrief(item, brand, {
      outPath: "/tmp/scene-intro/intro.mp4",
      workdir: "/tmp/scene-intro",
    })
    expect(brief.resultPath).toBe("/tmp/scene-intro/result.json")
  })

  it("defaults maxRounds to 3 when omitted", () => {
    const brief = buildBrief(item, brand, { outPath: "/tmp/out.mp4", workdir: "/tmp" })
    expect(brief.maxRounds).toBe(3)
  })

  it("prompt contains the brand accent, duration, outPath, and resultPath (CONTEXT)", () => {
    const brief = buildBrief(item, brand, { outPath: "/tmp/scene-intro/intro.mp4", workdir: "/tmp/scene-intro" })

    expect(brief.prompt).toContain("#5B8CFF")
    expect(brief.prompt).toContain("2500ms")
    expect(brief.prompt).toContain("/tmp/scene-intro/intro.mp4")
    expect(brief.prompt).toContain("/tmp/scene-intro/result.json")
  })

  it("prompt calls out fontsEmbedded as part of the self-report", () => {
    const brief = buildBrief(item, brand, { outPath: "/tmp/out.mp4", workdir: "/tmp" })
    expect(brief.prompt).toContain("fontsEmbedded")
  })

  it("prompt prescribes exact fonts when the brand lists them", () => {
    const brandWithFonts: Brand = {
      ...brand,
      fonts: [
        { family: "Fraunces", weights: [400, 700], href: "https://example.com/fraunces.woff2" },
        { family: "Inter" },
      ],
    }
    const brief = buildBrief(item, brandWithFonts, { outPath: "/tmp/out.mp4", workdir: "/tmp" })
    expect(brief.prompt).toContain("EMBED THESE EXACTLY")
    expect(brief.prompt).toContain("Fraunces")
    expect(brief.prompt).toContain("Inter")
  })

  it("prompt has no fonts block when the brand lists none", () => {
    const brief = buildBrief(item, brand, { outPath: "/tmp/out.mp4", workdir: "/tmp" })
    expect(brief.prompt).not.toContain("EMBED THESE EXACTLY")
  })

  it("prompt points at the scene-kit method instead of inlining it", () => {
    const brief = buildBrief(item, brand, { outPath: "/tmp/out.mp4", workdir: "/tmp" })
    const kitDir = resolveSceneKitDir()

    // (b) references the kit, by absolute path
    expect(brief.prompt).toContain(`${kitDir}/SKILL.md`)
    expect(brief.prompt).toContain(`${kitDir}/capture.mjs`)
    expect(brief.prompt).toContain(`${kitDir}/encode.md`)

    // (c) does NOT re-inline the old step-by-step method prose
    expect(brief.prompt).not.toContain("Fix what you see")
    expect(brief.prompt).not.toContain("Launch headless Chrome")
    expect(brief.prompt).not.toContain("Use the tools you have")
  })

  it("describes prev/next neighbors when given, and their absence when not", () => {
    const prev: SceneItem = { ...item, id: "cold-open", data: { title: "Cold Open" } }
    const next: SceneItem = { ...item, id: "cta", data: { title: "Join Us" } }

    const withNeighbors = buildBrief(item, brand, {
      outPath: "/tmp/out.mp4",
      workdir: "/tmp",
      neighbors: { prev, next },
    })
    expect(withNeighbors.prompt).toContain("Cold Open")
    expect(withNeighbors.prompt).toContain("Join Us")

    const withoutNeighbors = buildBrief(item, brand, { outPath: "/tmp/out.mp4", workdir: "/tmp" })
    expect(withoutNeighbors.prompt).toContain("opening scene")
    expect(withoutNeighbors.prompt).toContain("closing scene")
  })
})
