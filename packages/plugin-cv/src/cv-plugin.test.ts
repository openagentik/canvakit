import { describe, it, expect } from "vitest"
import { resolve } from "node:path"
import { createRegistry, generate } from "@canvakit/agent"
import { render } from "@canvakit/core"
import { cvPlugin, register, cvInputSchema, type CvInput } from "./index.js"
import { buildExportInput } from "./cv-plugin.js"

// The real one-page résumé this plugin exists to render.
const TEMPLATE_DIR = resolve(__dirname, "../../../apps/web/templates/cv")
const TEMPLATE = "cv-onepage.canvakit.html"
const DATA_EN = "jeremy-andre.en.onepage.cv.json"

const baseInput: CvInput = {
  templatePath: TEMPLATE,
  dataPath: DATA_EN,
  design: "coinbase.design.md",
  fonts: "embed",
}

describe("cvPlugin — contract", () => {
  it("declares the cv type + pdf output + refine capability", () => {
    expect(cvPlugin.type).toBe("cv")
    expect(cvPlugin.output).toBe("pdf")
    expect(cvPlugin.preview).toBeTypeOf("function")
    expect(cvPlugin.refine).toBeDefined()
  })

  it("validates input against its own schema", () => {
    expect(cvInputSchema.safeParse(baseInput).success).toBe(true)
    expect(cvInputSchema.safeParse({}).success).toBe(false)
    expect(
      cvInputSchema.safeParse({ templatePath: "", dataPath: "x" }).success
    ).toBe(false)
    expect(
      cvInputSchema.safeParse({ templatePath: "t", fonts: "woff" }).success
    ).toBe(false)
  })
})

describe("cvPlugin — registry wiring", () => {
  it('register() makes "cv" resolvable + listable', async () => {
    const registry = createRegistry()
    register(registry)
    expect(await registry.resolve("cv")).not.toBeNull()
    expect(await registry.list()).toContain("cv")
  })

  it("generate() surfaces UnknownPluginTypeError for an unregistered type", async () => {
    const registry = createRegistry()
    register(registry)
    await expect(generate("report", baseInput, { registry })).rejects.toThrow(
      /no plugin registered/
    )
  })
})

describe("cvPlugin — refine boundary (pure, no render)", () => {
  const { refine } = cvPlugin
  if (!refine) throw new Error("cv plugin must be refinable")

  it("rubric leads with the one-page criterion", () => {
    expect(refine.rubric.map(r => r.id)).toContain("one-page")
  })

  it("editableScope is presentation-only — data content is off-limits", () => {
    expect(refine.editableScope.fields).toEqual([
      "design",
      "fonts",
      "photo",
      "layout",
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
    expect(next.dataPath).toBe(DATA_EN) // prose/data untouched
    expect(baseInput.design).toBe("coinbase.design.md") // no in-place mutation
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

  it("apply sets layout.projectsPosition without touching other layout keys", () => {
    const withStyle = refine.apply(baseInput, {
      path: "layout.highlightsStyle",
      value: "stats",
    })
    const next = refine.apply(withStyle, {
      path: "layout.projectsPosition",
      value: "sidebar",
    })
    expect(next.layout).toEqual({
      highlightsStyle: "stats",
      projectsPosition: "sidebar",
    })
  })

  it("apply rejects an invalid layout enum value", () => {
    expect(() =>
      refine.apply(baseInput, {
        path: "layout.projectsPosition",
        value: "top",
      })
    ).toThrow()
  })
})

// Real Chrome render — proves the plugin produces a single-page A4 PDF from the
// actual template + data. Gated behind CANVAKIT_E2E so CI without a browser
// stays green; run locally with `CANVAKIT_E2E=1 pnpm --filter @canvakit/plugin-cv test`.
describe("cvPlugin — dataPath resolution (loud, no silent blank)", () => {
  // The resolution + throw happen in buildExportInput, BEFORE any render, so
  // these run without Chrome (no CANVAKIT_E2E gate needed).
  it("rejects a dataPath that resolves to nothing (cwd nor template-relative)", async () => {
    const registry = createRegistry()
    register(registry)
    await expect(
      generate(
        "cv",
        { templatePath: TEMPLATE, dataPath: "does/not/exist.cv.json" },
        { registry, ctx: { cwd: TEMPLATE_DIR } }
      )
    ).rejects.toThrow(/cv dataPath not found/)
  })

  // Success path: a cwd-relative (here, also template-relative since cwd IS
  // the template dir) dataPath override actually swaps in the overridden
  // data file's content — not just "doesn't throw". Rendering the body (via
  // @canvakit/core, no Chrome needed) proves the swap reached the template.
  it("a cwd/template-relative dataPath override swaps in the overridden data file's content", async () => {
    const exportInput = await buildExportInput(
      { ...baseInput, dataPath: "jeremy-andre.fr.onepage.cv.json" },
      { cwd: TEMPLATE_DIR }
    )
    if (!exportInput.filesystem) {
      throw new Error("buildExportInput must always set a filesystem")
    }
    const result = await render({
      ...exportInput,
      filesystem: exportInput.filesystem,
    })
    expect(result.body).toContain("Ingénieur IA")
    expect(result.body).not.toContain(
      "AI Engineer · Fullstack Developer · Founder"
    )
  })
})

describe("cvPlugin — photo path resolution (no render)", () => {
  it("resolves a real relative file path to an embedded base64 data-URI", async () => {
    const exportInput = await buildExportInput(
      { ...baseInput, photo: "./assets/headshot-face.png" },
      { cwd: TEMPLATE_DIR }
    )
    const photo = exportInput.variables?.photo
    expect(typeof photo).toBe("string")
    expect(photo as string).toMatch(/^data:image\/png;base64,/)
  })

  it("passes a data-URI/URL photo value through unchanged", async () => {
    const exportInput = await buildExportInput(
      { ...baseInput, photo: "https://example.com/me.jpg" },
      { cwd: TEMPLATE_DIR }
    )
    expect(exportInput.variables?.photo).toBe("https://example.com/me.jpg")
  })

  it("throws loudly for a photo path that resolves to nothing", async () => {
    await expect(
      buildExportInput(
        { ...baseInput, photo: "./assets/does-not-exist.png" },
        { cwd: TEMPLATE_DIR }
      )
    ).rejects.toThrow(/photo file not found/)
  })

  it("flattens layout.* into the plain booleans the template branches on", async () => {
    const exportInput = await buildExportInput(
      {
        ...baseInput,
        layout: { projectsPosition: "sidebar", highlightsStyle: "stats" },
      },
      { cwd: TEMPLATE_DIR }
    )
    expect(exportInput.variables?.projectsInSidebar).toBe(true)
    expect(exportInput.variables?.highlightsStatsStyle).toBe(true)
  })
})

const e2e = process.env.CANVAKIT_E2E ? describe : describe.skip
e2e("cvPlugin — render (real Chrome, gated)", () => {
  it("renders the one-page résumé to a single-page PDF", async () => {
    const registry = createRegistry()
    register(registry)
    const artifact = await generate("cv", baseInput, {
      registry,
      ctx: { cwd: TEMPLATE_DIR },
    })
    expect(artifact.format).toBe("pdf")
    expect(artifact.filename).toBe("cv-onepage.pdf")
    expect(artifact.bytes.length).toBeGreaterThan(1000)
    const pageCount = (
      artifact.bytes.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []
    ).length
    expect(pageCount).toBe(1)
  }, 60_000)
})
