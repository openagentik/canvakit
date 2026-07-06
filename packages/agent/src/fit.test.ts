import { describe, it, expect } from "vitest"
import { z } from "zod"
import { fitToPages, pdfPageCount } from "./fit.js"
import { createRegistry, erasePlugin } from "./registry.js"
import type { CanvakitPlugin } from "./types.js"

/** Build fake PDF bytes with `n` page objects. */
function fakePdf(n: number): Buffer {
  return Buffer.from(`%PDF-1.4\n${"/Type /Page \n".repeat(n)}%%EOF`, "latin1")
}

interface FakeIn {
  bandwidth: number
  variables?: Record<string, unknown>
}

/** A stub plugin whose page count shrinks as `variables.density` drops below 1. */
function makeRegistry() {
  const plugin: CanvakitPlugin<FakeIn> = {
    type: "fake",
    input: z.object({
      bandwidth: z.number(),
      variables: z.record(z.string(), z.unknown()).optional(),
    }),
    output: "pdf",
    async render(input) {
      const d = Number(input.variables?.density ?? 1)
      // 3 pages at density 1, one fewer per 0.05 shrink, floored at 1.
      const pages = Math.max(1, 3 - Math.floor((1 - d) / 0.05))
      return { bytes: fakePdf(pages), format: "pdf", filename: "f.pdf" }
    },
  }
  const r = createRegistry([erasePlugin(plugin)])
  return r
}

describe("pdfPageCount", () => {
  it("counts /Type /Page objects", () => {
    expect(pdfPageCount(fakePdf(1))).toBe(1)
    expect(pdfPageCount(fakePdf(3))).toBe(3)
  })
})

describe("fitToPages", () => {
  it("shrinks density until the artifact fits one page", async () => {
    const registry = makeRegistry()
    const res = await fitToPages("fake", { bandwidth: 1 }, { registry, maxPages: 1, step: 0.05 })
    expect(res.fitted).toBe(true)
    expect(res.pages).toBe(1)
    expect(res.density).toBeLessThan(1)
    expect(res.rounds[0]).toEqual({ density: 1, pages: 3 })
    expect(res.rounds.at(-1)!.pages).toBe(1)
  })

  it("returns immediately when it already fits", async () => {
    const registry = makeRegistry()
    const res = await fitToPages("fake", { bandwidth: 1 }, { registry, maxPages: 3, step: 0.05 })
    expect(res.density).toBe(1)
    expect(res.rounds).toHaveLength(1)
  })

  it("stops at the density floor even if still over budget", async () => {
    const registry = makeRegistry()
    const res = await fitToPages("fake", { bandwidth: 1 }, {
      registry,
      maxPages: 1,
      step: 0.05,
      minDensity: 0.95, // floor hit before reaching 1 page
    })
    expect(res.density).toBeGreaterThanOrEqual(0.95)
    // floor reached while still over budget → must honestly report not fitted.
    expect(res.pages).toBeGreaterThan(1)
    expect(res.fitted).toBe(false)
  })

  it("reports fitted:false when the page count can't be read (never a fake 0-page success)", async () => {
    const registry = createRegistry([
      erasePlugin<FakeIn>({
        type: "blank",
        input: z.object({
          bandwidth: z.number(),
          variables: z.record(z.string(), z.unknown()).optional(),
        }),
        output: "pdf",
        async render() {
          return { bytes: Buffer.from("not a real pdf"), format: "pdf", filename: "b.pdf" }
        },
      }),
    ])
    const res = await fitToPages("blank", { bandwidth: 1 }, { registry, maxPages: 1 })
    expect(res.pages).toBe(0)
    expect(res.fitted).toBe(false)
  })
})
