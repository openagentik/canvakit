/**
 * Medium → export defaults, page geometry, and the format-resolution wiring in
 * exportHtml/exportCanvas. The pdf path uses an injected fake renderer that
 * records the HTML it received, so we can assert the `@page` CSS was injected
 * without a browser.
 */

import { describe, it, expect } from "vitest"

import {
  exportHtml,
  exportCanvas,
  mediumDefaults,
  mergePageSpec,
  resolvePageSize,
  pageCssFor,
  wantsDocumentChrome,
  applyPageCss,
  type ChromeRenderer,
} from "./index.js"

function fakeRenderer(): ChromeRenderer & { lastHtml: string } {
  const self = {
    lastHtml: "",
    async toPdf(html: string) {
      self.lastHtml = html
      return Buffer.from("%PDF-1.4 fake")
    },
    async toPng(html: string) {
      self.lastHtml = html
      return Buffer.from("\x89PNG fake")
    },
  }
  return self
}

describe("mediumDefaults", () => {
  it("maps each medium to a format + geometry", () => {
    expect(mediumDefaults("web").format).toBe("html-zip")
    expect(mediumDefaults("document").format).toBe("pdf")
    expect(mediumDefaults("document").pageSpec).toMatchObject({
      size: "A4",
      orientation: "portrait",
    })
    expect(mediumDefaults("presentation").pageSpec).toMatchObject({
      size: "16:9",
    })
    expect(mediumDefaults("image").format).toBe("png")
  })
})

describe("resolvePageSize", () => {
  it("named paper, aspect ratios, pixels, raw, orientation-only", () => {
    expect(resolvePageSize("A4")).toBe("A4")
    expect(resolvePageSize("A4", "landscape")).toBe("A4 landscape")
    expect(resolvePageSize("16:9")).toBe("1280px 720px")
    expect(resolvePageSize("1080x1080")).toBe("1080px 1080px")
    expect(resolvePageSize("1200x630")).toBe("1200px 630px")
    expect(resolvePageSize("210mm 297mm")).toBe("210mm 297mm") // raw passthrough
    expect(resolvePageSize(undefined, "landscape")).toBe("landscape")
    expect(resolvePageSize(undefined)).toBeNull()
  })
})

describe("pageCssFor", () => {
  it("emits @page geometry", () => {
    const css = pageCssFor({
      size: "A4",
      orientation: "portrait",
      margin: "18mm",
    })
    expect(css).toContain("@page {")
    expect(css).toContain("size: A4 portrait;")
    expect(css).toContain("margin: 18mm;")
  })
  it("emits a full-bleed cover rule", () => {
    expect(pageCssFor({ cover: true })).toContain("@page :first { margin: 0; }")
  })
  it("does NOT emit page-number / header CSS (that's the document renderer)", () => {
    const css = pageCssFor({
      size: "A4",
      header: "X",
      footer: "Y",
      pageNumbers: true,
    })
    expect(css).not.toMatch(/@top-center|@bottom|counter\(page/)
  })
  it("null when the spec implies no page rules", () => {
    expect(pageCssFor(undefined)).toBeNull()
    expect(pageCssFor({ header: "only chrome, no geometry" })).toBeNull()
  })
})

describe("wantsDocumentChrome", () => {
  it("true for header/footer/page numbers; false for plain geometry", () => {
    expect(wantsDocumentChrome({ pageNumbers: true })).toBe(true)
    expect(wantsDocumentChrome({ header: "Confidential" })).toBe(true)
    expect(wantsDocumentChrome({ size: "A4", margin: "18mm" })).toBe(false)
    expect(wantsDocumentChrome(undefined)).toBe(false)
  })
})

describe("mergePageSpec", () => {
  it("override wins field-by-field", () => {
    expect(
      mergePageSpec({ size: "A4", margin: "18mm" }, { margin: "0" })
    ).toEqual({
      size: "A4",
      margin: "0",
    })
    expect(mergePageSpec(undefined, { size: "Letter" })).toEqual({
      size: "Letter",
    })
    expect(mergePageSpec({ size: "A4" }, undefined)).toEqual({ size: "A4" })
  })
})

describe("applyPageCss", () => {
  it("injects right after <head> so author styles still win the cascade", () => {
    const out = applyPageCss(
      "<html><head><style>x</style></head><body></body></html>",
      "@page { margin: 0; }"
    )
    expect(out).toMatch(
      /<head><style data-canvakit="page">[\s\S]*@page \{ margin: 0; \}/
    )
    // ours comes BEFORE the author's <style>x</style>
    expect(out.indexOf("data-canvakit")).toBeLessThan(out.indexOf("<style>x"))
  })
  it("prepends when there is no <head>", () => {
    expect(applyPageCss("<div>x</div>", "@page{}")).toMatch(
      /^<style data-canvakit="page">/
    )
  })
  it("no-op on null css", () => {
    expect(applyPageCss("<p>x</p>", null)).toBe("<p>x</p>")
  })
})

describe("exportHtml — medium supplies the format + page geometry", () => {
  const html =
    "<!doctype html><html><head></head><body><h1>Hi</h1></body></html>"

  it("medium:web → html-zip (no format restated)", async () => {
    const a = await exportHtml(html, { medium: "web" })
    expect(a.format).toBe("html-zip")
    expect(a.filename).toBe("canvas.zip")
  })

  it("medium:document → pdf with A4 portrait @page injected", async () => {
    const r = fakeRenderer()
    const a = await exportHtml(html, {
      medium: "document",
      name: "report",
      renderer: r,
    })
    expect(a.format).toBe("pdf")
    expect(a.filename).toBe("report.pdf")
    expect(r.lastHtml).toContain("size: A4 portrait;")
    expect(r.lastHtml).toContain("margin: 18mm;")
  })

  it("medium:presentation → pdf with 16:9 @page injected", async () => {
    const r = fakeRenderer()
    await exportHtml(html, { medium: "presentation", renderer: r })
    expect(r.lastHtml).toContain("size: 1280px 720px;")
  })

  it("medium:image → png", async () => {
    const r = fakeRenderer()
    const a = await exportHtml(html, { medium: "image", renderer: r })
    expect(a.format).toBe("png")
  })

  it("an explicit format wins over the medium default", async () => {
    const r = fakeRenderer()
    const a = await exportHtml(html, {
      medium: "web",
      format: "pdf",
      renderer: r,
    })
    expect(a.format).toBe("pdf")
  })

  it("an explicit pageSpec overrides the medium geometry", async () => {
    const r = fakeRenderer()
    await exportHtml(html, {
      medium: "document",
      pageSpec: { margin: "0", cover: true },
      renderer: r,
    })
    expect(r.lastHtml).toContain("margin: 0;")
    expect(r.lastHtml).toContain("@page :first { margin: 0; }")
  })
})

describe("exportCanvas — medium comes from frontmatter", () => {
  it("a medium:document template exports a pdf without the caller restating it", async () => {
    const template = [
      "---",
      "template: true",
      "medium: document",
      "page: { size: A4, margin: 20mm }",
      "---",
      "<h1>{{title}}</h1>",
    ].join("\n")
    const r = fakeRenderer()
    const a = await exportCanvas(
      { template, variables: { title: "Q2" } },
      { renderer: r }
    )
    expect(a.format).toBe("pdf")
    expect(r.lastHtml).toContain("size: A4")
    expect(r.lastHtml).toContain("margin: 20mm;")
    expect(r.lastHtml).toContain("<h1>Q2</h1>")
  })
})
