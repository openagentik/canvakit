import { describe, it, expect } from "vitest"
import { resolve } from "node:path"
import { createRegistry, generate } from "@canvakit/agent"
import { render } from "@canvakit/core"
import {
  slidesPlugin,
  register,
  slidesInputSchema,
  type SlidesInput,
} from "./index.js"
import { buildExportInput } from "./slides-plugin.js"

const FIXTURE_DIR = resolve(__dirname, "../fixtures")
const TEMPLATE = "slides.canvakit.html"
const DATA = "demo-slides.data.json"
const DATA_FR = "demo-slides.fr.data.json"

const baseInput: SlidesInput = {
  templatePath: TEMPLATE,
  dataPath: DATA,
  design: "agentik.design.md",
  fonts: "embed",
}

describe("slidesPlugin — contract", () => {
  it("declares the slides type + pdf output + refine capability", () => {
    expect(slidesPlugin.type).toBe("slides")
    expect(slidesPlugin.output).toBe("pdf")
    expect(slidesPlugin.preview).toBeTypeOf("function")
    expect(slidesPlugin.refine).toBeDefined()
  })

  it("validates input against its own schema", () => {
    expect(slidesInputSchema.safeParse(baseInput).success).toBe(true)
    expect(slidesInputSchema.safeParse({}).success).toBe(false)
    expect(
      slidesInputSchema.safeParse({ templatePath: "", dataPath: "x" }).success
    ).toBe(false)
    expect(
      slidesInputSchema.safeParse({ templatePath: "t", fonts: "woff" }).success
    ).toBe(false)
  })
})

describe("slidesPlugin — registry wiring", () => {
  it('register() makes "slides" resolvable + listable', async () => {
    const registry = createRegistry()
    register(registry)
    expect(await registry.resolve("slides")).not.toBeNull()
    expect(await registry.list()).toContain("slides")
  })

  it("generate() surfaces UnknownPluginTypeError for an unregistered type", async () => {
    const registry = createRegistry()
    register(registry)
    await expect(generate("cv", baseInput, { registry })).rejects.toThrow(
      /no plugin registered/
    )
  })
})

describe("slidesPlugin — refine boundary (pure, no render)", () => {
  const { refine } = slidesPlugin
  if (!refine) throw new Error("slides plugin must be refinable")

  it("rubric leads with the legible criterion", () => {
    expect(refine.rubric.map(r => r.id)).toContain("legible")
  })

  it("editableScope is presentation-only — slide content is off-limits", () => {
    expect(refine.editableScope.fields).toEqual([
      "design",
      "fonts",
      "variables",
    ])
    expect(refine.editableScope.fields).not.toContain("dataPath")
    expect(refine.editableScope.fields).not.toContain("templatePath")
  })

  it("apply swaps the designkit without touching the data source", () => {
    const next = refine.apply(baseInput, {
      path: "design",
      value: "dk:atelier",
    })
    expect(next.design).toBe("dk:atelier")
    expect(next.dataPath).toBe(DATA)
    expect(baseInput.design).toBe("agentik.design.md")
  })

  it("apply sets a presentational variable under variables.*", () => {
    const next = refine.apply(baseInput, {
      path: "variables.compact",
      value: 1,
    })
    expect(next.variables).toEqual({ compact: 1 })
  })

  it("apply rejects an out-of-scope edit path (e.g. the data source)", () => {
    expect(() =>
      refine.apply(baseInput, { path: "dataPath", value: "evil.json" })
    ).toThrow(/outside editableScope/)
  })

  it("apply rejects a type-mismatched value for an in-scope field", () => {
    expect(() =>
      refine.apply(baseInput, { path: "fonts", value: "woff2" })
    ).toThrow()
  })
})

describe("slidesPlugin — dataPath resolution (loud, no silent blank)", () => {
  it("rejects a dataPath that resolves to nothing", async () => {
    const registry = createRegistry()
    register(registry)
    await expect(
      generate(
        "slides",
        { templatePath: TEMPLATE, dataPath: "does/not/exist.json" },
        { registry, ctx: { cwd: FIXTURE_DIR } }
      )
    ).rejects.toThrow(/slides dataPath not found/)
  })

  it("a dataPath override swaps in the overridden data file's content", async () => {
    const exportInput = await buildExportInput(
      {
        templatePath: TEMPLATE,
        dataPath: DATA,
        design: "agentik.design.md",
        fonts: "embed",
      },
      { cwd: FIXTURE_DIR }
    )
    const frInput = await buildExportInput(
      {
        templatePath: TEMPLATE,
        dataPath: DATA_FR,
        design: "agentik.design.md",
        fonts: "embed",
      },
      { cwd: FIXTURE_DIR }
    )
    expect(frInput.template).not.toBe(exportInput.template)
    // Both should reference their respective data files in the frontmatter path.
    expect(exportInput.template).toContain('path: "/demo-slides.data.json"')
    expect(frInput.template).toContain('path: "/demo-slides.fr.data.json"')
  })
})

const e2e = process.env.CANVAKIT_E2E ? describe : describe.skip
e2e("slidesPlugin — render (real Chrome, gated)", () => {
  it("renders the 3-slide deck to a PDF", async () => {
    const registry = createRegistry()
    register(registry)
    const artifact = await generate("slides", baseInput, {
      registry,
      ctx: { cwd: FIXTURE_DIR },
    })
    expect(artifact.format).toBe("pdf")
    expect(artifact.filename).toBe("slides.pdf")
    expect(artifact.bytes.length).toBeGreaterThan(1000)
    const pageCount = (
      artifact.bytes.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []
    ).length
    expect(pageCount).toBe(3)
  }, 60_000)
})
