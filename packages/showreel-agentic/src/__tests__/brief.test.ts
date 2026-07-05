import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, it } from "vitest"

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
  let workdir: string

  afterEach(() => {
    if (workdir) rmSync(workdir, { recursive: true, force: true })
  })

  function freshWorkdir(): string {
    workdir = mkdtempSync(join(tmpdir(), "showreel-agentic-brief-test-"))
    return workdir
  }

  it("carries the brand, duration, and outPath/workdir through untouched", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, {
      outPath: join(dir, "intro.mp4"),
      workdir: dir,
      maxRounds: 3,
    })

    expect(brief.outPath).toBe(join(dir, "intro.mp4"))
    expect(brief.workdir).toBe(dir)
    expect(brief.durationMs).toBe(2500)
    expect(brief.item).toBe(item)
    expect(brief.brand).toBe(brand)
    expect(brief.maxRounds).toBe(3)
  })

  it("derives resultPath as result.json next to outPath", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, { outPath: join(dir, "intro.mp4"), workdir: dir })
    expect(brief.resultPath).toBe(join(dir, "result.json"))
  })

  it("defaults maxRounds to 3 when omitted", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, { outPath: join(dir, "out.mp4"), workdir: dir })
    expect(brief.maxRounds).toBe(3)
  })

  it("prompt contains the brand accent, duration, outPath, and resultPath (CONTEXT)", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, { outPath: join(dir, "intro.mp4"), workdir: dir })

    expect(brief.prompt).toContain("#5B8CFF")
    expect(brief.prompt).toContain("2500ms")
    expect(brief.prompt).toContain(join(dir, "intro.mp4"))
    expect(brief.prompt).toContain(join(dir, "result.json"))
  })

  it("prompt calls out fontsEmbedded as part of the self-report", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, { outPath: join(dir, "out.mp4"), workdir: dir })
    expect(brief.prompt).toContain("fontsEmbedded")
  })

  it("prompt prescribes exact fonts when the brand lists them", async () => {
    const dir = freshWorkdir()
    const brandWithFonts: Brand = {
      ...brand,
      fonts: [
        { family: "Fraunces", weights: [400, 700], href: "https://example.com/fraunces.woff2" },
        { family: "Inter" },
      ],
    }
    const brief = await buildBrief(item, brandWithFonts, { outPath: join(dir, "out.mp4"), workdir: dir })
    expect(brief.prompt).toContain("EMBED THESE EXACTLY")
    expect(brief.prompt).toContain("Fraunces")
    expect(brief.prompt).toContain("Inter")
  })

  it("prompt has no fonts block when the brand lists none", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, { outPath: join(dir, "out.mp4"), workdir: dir })
    expect(brief.prompt).not.toContain("EMBED THESE EXACTLY")
  })

  it("prompt points at the scene-kit method instead of inlining it", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, { outPath: join(dir, "out.mp4"), workdir: dir })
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

  it("describes prev/next neighbors when given, and their absence when not", async () => {
    const dir = freshWorkdir()
    const prev: SceneItem = { ...item, id: "cold-open", data: { title: "Cold Open" } }
    const next: SceneItem = { ...item, id: "cta", data: { title: "Join Us" } }

    const withNeighbors = await buildBrief(item, brand, {
      outPath: join(dir, "out.mp4"),
      workdir: dir,
      neighbors: { prev, next },
    })
    expect(withNeighbors.prompt).toContain("Cold Open")
    expect(withNeighbors.prompt).toContain("Join Us")

    const withoutNeighbors = await buildBrief(item, brand, { outPath: join(dir, "out2.mp4"), workdir: dir })
    expect(withoutNeighbors.prompt).toContain("opening scene")
    expect(withoutNeighbors.prompt).toContain("closing scene")
  })

  it("resolves item.template to a canva, writes it into workdir, and points the prompt at it", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, { outPath: join(dir, "out.mp4"), workdir: dir })

    expect(brief.canva).toBeDefined()
    expect(brief.canva?.templateId).toBe("builtin:hero-split")
    expect(brief.canva?.slots).toEqual(["title", "subtitle"])
    expect(brief.canva?.path).toBe(join(dir, "canva.html"))
    expect(existsSync(brief.canva?.path ?? "")).toBe(true)

    const written = readFileSync(brief.canva?.path ?? "", "utf8")
    expect(written).toContain("Naia")
    expect(written).toContain("Relational AI")

    expect(brief.prompt).toContain(join(dir, "canva.html"))
    expect(brief.prompt).toContain("REFINE it")
  })

  it("prompt no longer instructs authoring the scene from scratch", async () => {
    const dir = freshWorkdir()
    const brief = await buildBrief(item, brand, { outPath: join(dir, "out.mp4"), workdir: dir })
    expect(brief.prompt.toLowerCase()).not.toContain("from scratch")
  })

  it("degrades gracefully — no canva, but still a coherent prompt — for an unresolvable template ref", async () => {
    const dir = freshWorkdir()
    const unresolvable: SceneItem = { ...item, template: "totally-unknown-template" }
    const brief = await buildBrief(unresolvable, brand, { outPath: join(dir, "out.mp4"), workdir: dir })

    expect(brief.canva).toBeUndefined()
    expect(brief.prompt).toContain("No starting canva resolved")
    expect(existsSync(join(dir, "canva.html"))).toBe(false)
  })
})
