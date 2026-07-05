import { describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "../../core/index.js"
import { renderSceneHtml } from "../index.js"

const item: SceneItem = {
  kind: "scene",
  id: "intro",
  template: "hero-split",
  data: { title: "Naia", subtitle: "Relational AI" },
  duration: 2500,
}

describe("renderSceneHtml — brand.fonts", () => {
  it("injects no font markup when brand.fonts is absent (unchanged behaviour)", () => {
    const brand: Brand = { tokens: { accent: "#5B8CFF" } }
    const html = renderSceneHtml(item, brand)
    expect(html).not.toContain("@font-face")
    expect(html).not.toContain("<link")
  })

  it("embeds a @font-face block for a font whose href is a font file", () => {
    const brand: Brand = {
      tokens: { accent: "#5B8CFF" },
      fonts: [{ family: "Fraunces", weights: [400, 700], href: "https://example.com/fraunces.woff2" }],
    }
    const html = renderSceneHtml(item, brand)
    expect(html).toContain("@font-face")
    expect(html).toContain("font-family: 'Fraunces'")
    expect(html).toContain("font-weight: 400")
    expect(html).toContain("font-weight: 700")
    expect(html).toContain("format('woff2')")
    expect(html).toContain("url(https://example.com/fraunces.woff2)")
  })

  it("embeds a @font-face block for a data: URI href", () => {
    const brand: Brand = {
      tokens: {},
      fonts: [{ family: "Inline", href: "data:font/woff2;base64,AAAA" }],
    }
    const html = renderSceneHtml(item, brand)
    expect(html).toContain("@font-face")
    expect(html).toContain("url(data:font/woff2;base64,AAAA)")
  })

  it("links a stylesheet for a font whose href isn't a recognised font-file extension", () => {
    const brand: Brand = {
      tokens: {},
      fonts: [{ family: "Inter", href: "https://fonts.googleapis.com/css2?family=Inter" }],
    }
    const html = renderSceneHtml(item, brand)
    expect(html).toContain('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">')
    expect(html).not.toContain("@font-face")
  })

  it("skips a font with no href entirely", () => {
    const brand: Brand = { tokens: {}, fonts: [{ family: "NoHref" }] }
    const html = renderSceneHtml(item, brand)
    expect(html).not.toContain("@font-face")
    expect(html).not.toContain("<link")
  })
})
