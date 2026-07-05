import { describe, expect, it } from "vitest"

import type { Brand } from "../../core/index.js"
import { resolveSceneTemplate } from "../registry.js"
import { renderCanva } from "../render-canva.js"

async function heroTemplate() {
  const template = await resolveSceneTemplate("builtin:hero", { fs: emptyFs })
  if (!template) throw new Error("builtin:hero must resolve")
  return template
}

const emptyFs = {
  async readFile(): Promise<string> {
    throw new Error("not used")
  },
  async exists() {
    return false
  },
  async writeFile() {},
  async readdir() {
    return []
  },
}

describe("renderCanva", () => {
  it("renders builtin:hero with title/subtitle and the brand's accent token — real core + designkit, no Chrome", async () => {
    const template = await heroTemplate()
    const brand: Brand = { preset: "dk:heritage", tokens: { accent: "#FF6A3D" } }

    const html = await renderCanva(template, { title: "Naia", subtitle: "Relational AI" }, brand)

    expect(html).toContain("Naia")
    expect(html).toContain("Relational AI")
    // The accent flows through $design.colors.accent (designkitExtension's
    // context contribution), not a hard-coded literal — this proves the
    // real core render() + designkit bridge ran, not a stub.
    expect(html).toContain("#FF6A3D")
    expect(html).toContain("<!doctype html>")
  })

  it("falls back to the same default accent the old SCENE_TEMPLATES used when the brand has none", async () => {
    const template = await heroTemplate()
    const brand: Brand = { tokens: {} }

    const html = await renderCanva(template, { title: "X", subtitle: "Y" }, brand)

    expect(html).toContain("#5B8CFF")
  })

  it("merges data over template.defaults (data wins)", async () => {
    const template = await heroTemplate()
    const withDefaults = { ...template, defaults: { title: "Default Title", subtitle: "Default Sub" } }
    const brand: Brand = { tokens: {} }

    const html = await renderCanva(withDefaults, { title: "Overridden" }, brand)

    expect(html).toContain("Overridden")
    expect(html).toContain("Default Sub")
    expect(html).not.toContain("Default Title")
  })

  it("embeds brand.fonts as @font-face blocks in the rendered head", async () => {
    const template = await heroTemplate()
    const brand: Brand = {
      tokens: {},
      fonts: [{ family: "Fraunces", weights: [600], href: "data:font/woff2;base64,AAAA" }],
    }

    const html = await renderCanva(template, { title: "X", subtitle: "Y" }, brand)

    expect(html).toContain("@font-face")
    expect(html).toContain("font-family: 'Fraunces'")
  })
})
