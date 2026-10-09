import { promises as fs } from "node:fs"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

import type { FilesystemLike } from "@canvakit/core"
import {
  render_illustration,
  renderIllustration,
  renderIllustrationDriver,
  readPngDimensions,
  withDesignKitOverlay,
} from "../src/index.js"

const here = path.dirname(fileURLToPath(import.meta.url))

// A known-good 1x1 transparent PNG, used to pin IHDR parsing against real
// bytes rather than a hand-rolled buffer.
const ONE_PX_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

describe("readPngDimensions", () => {
  it("reads width/height from the PNG IHDR chunk", () => {
    const buf = Buffer.from(ONE_PX_PNG_BASE64, "base64")
    expect(readPngDimensions(buf)).toEqual({ width: 1, height: 1 })
  })
})

describe("withDesignKitOverlay", () => {
  function fakeFilesystem(): FilesystemLike {
    const files = new Map<string, string>([["template.html", "<html></html>"]])
    return {
      async readFile(p) {
        const key = p.replace(/^\/+/, "")
        if (!files.has(key)) throw new Error(`not found: ${p}`)
        return files.get(key)!
      },
      async writeFile(p, contents) {
        files.set(
          p.replace(/^\/+/, ""),
          typeof contents === "string" ? contents : contents.toString()
        )
      },
      async exists(p) {
        return files.has(p.replace(/^\/+/, ""))
      },
      async readdir() {
        return []
      },
    }
  }

  it("answers the virtual _design/<slug>.md path with the kit content", async () => {
    const inner = fakeFilesystem()
    const overlay = withDesignKitOverlay(
      inner,
      "demo",
      "---\nname: demo\n---\n"
    )
    await expect(overlay.readFile("_design/demo.md")).resolves.toBe(
      "---\nname: demo\n---\n"
    )
    await expect(overlay.exists("_design/demo.md")).resolves.toBe(true)
    // Leading `/` and `./` must compare the same as the bare virtual path.
    await expect(overlay.readFile("/_design/demo.md")).resolves.toBe(
      "---\nname: demo\n---\n"
    )
    await expect(overlay.readFile("./_design/demo.md")).resolves.toBe(
      "---\nname: demo\n---\n"
    )
  })

  it("delegates every other path to the inner filesystem", async () => {
    const inner = fakeFilesystem()
    const overlay = withDesignKitOverlay(inner, "demo", "kit content")
    await expect(overlay.readFile("template.html")).resolves.toBe(
      "<html></html>"
    )
    await expect(overlay.exists("template.html")).resolves.toBe(true)
    await expect(overlay.exists("_design/other.md")).resolves.toBe(false)
    await expect(overlay.readFile("missing.html")).rejects.toThrow()
  })
})

describe("render_illustration contract", () => {
  it("is an AIP-14 tool handle with the declared IO", () => {
    expect(render_illustration.id).toBe("render_illustration")
    expect(render_illustration.mutates).toContain("file:out")
  })

  it("is a builtin driver that implements the contract", () => {
    expect(renderIllustrationDriver.kind).toBe("builtin")
    expect(renderIllustrationDriver.implements.map(e => e.tool)).toContain(
      "render_illustration"
    )
  })

  it("accepts the minimal input", () => {
    expect(() =>
      render_illustration.inputSchema.parse({ template: "fig.canvakit.html" })
    ).not.toThrow()
  })

  it("rejects scale out of range", () => {
    expect(() =>
      render_illustration.inputSchema.parse({
        template: "fig.canvakit.html",
        scale: 9,
      })
    ).toThrow()
  })
})

describe("renderIllustration rejects a kitFile with an empty slug", () => {
  const fixturesDir = path.join(here, "fixtures/illustration")
  const template = path.join(fixturesDir, "fig.canvakit.html")

  it("rejects a kitFile whose basename reduces to an empty slug", async () => {
    await expect(
      renderIllustration({
        template,
        kitFile: path.join(fixturesDir, ".design.md"),
      })
    ).rejects.toThrow(/empty string/)
  })
})

describe("render_illustration renders a real PNG (E2E, needs Chrome)", () => {
  const fixturesDir = path.join(here, "fixtures/illustration")
  const template = path.join(fixturesDir, "fig.canvakit.html")
  const kitFile = path.join(fixturesDir, "demo.design.md")

  it.skipIf(process.env.CANVAKIT_E2E !== "1")(
    "renders the fixture figure with the demo kit",
    async () => {
      const out = path.join(fixturesDir, ".test-fig.png")
      try {
        const result = await renderIllustration({ template, kitFile, out })
        expect(result.format).toBe("png")
        // 800 CSS px template x default scale 2 — matches the proven manual
        // run (see BRIEF-render.md). Chrome's headless default viewport is
        // narrower (~756 CSS px) and `cssContentSize` only ever reports the
        // larger of viewport-or-content (it expands for overflow, never
        // shrinks for narrower content), so the fixture must be at or above
        // that width for the captured size to reflect the template, not the
        // viewport.
        expect(result.width).toBe(1600)
        await expect(fs.access(out)).resolves.toBeUndefined()
      } finally {
        await fs.rm(out, { force: true })
      }
    },
    120_000
  )
})
