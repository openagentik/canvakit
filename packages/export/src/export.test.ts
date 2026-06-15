/**
 * @canvakit/export — offline tests. The pixel/PDF formats go through an injected
 * fake {@link ChromeRenderer} (no browser), html-zip through an injected fake
 * asset loader (no network), and exportCanvas through the real `@canvakit/core`
 * render with a no-op filesystem. So the whole suite is hermetic — the live
 * Chrome path is proven separately.
 */

import { describe, it, expect, afterEach } from "vitest"
import JSZip from "jszip"

import {
  exportHtml,
  exportCanvas,
  extractAssetUrls,
  resolveRenderer,
  type ChromeRenderer,
  type FetchedAsset,
} from "./index.js"

/** A renderer that records its input and returns sentinel bytes — proves the
 *  dispatch wires html → the right method, without a browser. */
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

describe("exportHtml — format dispatch", () => {
  const html = "<!doctype html><h1>Hi</h1>"

  it("html → utf8 passthrough", async () => {
    const a = await exportHtml(html, { format: "html", name: "report" })
    expect(a.bytes.toString("utf8")).toBe(html)
    expect(a.mime).toMatch(/text\/html/)
    expect(a.filename).toBe("report.html")
  })

  it("pdf → ChromeRenderer.toPdf, application/pdf", async () => {
    const r = fakeRenderer()
    const a = await exportHtml(html, { format: "pdf", renderer: r })
    expect(r.lastHtml).toBe(html)
    expect(a.mime).toBe("application/pdf")
    expect(a.filename).toBe("canvas.pdf")
    expect(a.bytes.toString("utf8")).toContain("%PDF")
  })

  it("png → ChromeRenderer.toPng, image/png", async () => {
    const r = fakeRenderer()
    const a = await exportHtml(html, {
      format: "png",
      name: "shot",
      renderer: r,
    })
    expect(r.lastHtml).toBe(html)
    expect(a.mime).toBe("image/png")
    expect(a.filename).toBe("shot.png")
  })
})

describe("html-zip — self-contained bundle", () => {
  it("fetches referenced assets, rewrites refs, zips index.html + assets/", async () => {
    const html =
      '<img src="https://cdn.example.com/a.jpg"><img src="data:image/png;base64,AAAA">'
    const fetched: string[] = []
    const fetchAsset = async (url: string): Promise<FetchedAsset | null> => {
      fetched.push(url)
      return { bytes: Buffer.from("JPEGBYTES"), mime: "image/jpeg" }
    }

    const a = await exportHtml(html, { format: "html-zip", fetchAsset })
    expect(a.mime).toBe("application/zip")
    expect(a.filename).toBe("canvas.zip")
    // data: URI is inline → never fetched; only the remote one is.
    expect(fetched).toEqual(["https://cdn.example.com/a.jpg"])

    const zip = await JSZip.loadAsync(a.bytes)
    const index = await zip.file("index.html")!.async("string")
    // the remote ref was rewritten to a local assets/ path...
    expect(index).not.toContain("https://cdn.example.com/a.jpg")
    expect(index).toMatch(/src="assets\/asset-0-[^"]*a\.jpg"/)
    // ...the data: URI is untouched...
    expect(index).toContain("data:image/png;base64,AAAA")
    // ...and the asset bytes are in the bundle (files only, not the folder entry).
    const names = Object.keys(zip.files).filter(
      n => n.startsWith("assets/") && !zip.files[n]!.dir
    )
    expect(names.length).toBe(1)
    expect(await zip.file(names[0]!)!.async("string")).toBe("JPEGBYTES")
  })

  it("leaves a reference remote when the asset can't be fetched", async () => {
    const html = '<img src="https://cdn.example.com/dead.jpg">'
    const a = await exportHtml(html, {
      format: "html-zip",
      fetchAsset: async () => null,
    })
    const zip = await JSZip.loadAsync(a.bytes)
    const index = await zip.file("index.html")!.async("string")
    expect(index).toContain("https://cdn.example.com/dead.jpg") // unchanged
    expect(Object.keys(zip.files).some(n => n.startsWith("assets/asset"))).toBe(
      false
    )
  })
})

describe("extractAssetUrls", () => {
  it("collects src/href, skips data: and anchors, dedupes", () => {
    const html =
      '<img src="a.png"><link href="b.css"><a href="#top"><img src="a.png">' +
      '<img src="data:image/gif;base64,ZZ">'
    expect(extractAssetUrls(html).sort()).toEqual(["a.png", "b.css"])
  })
})

describe("resolveRenderer — the configurable engine knob", () => {
  const prev = process.env.CANVAKIT_RENDERER
  afterEach(() => {
    if (prev === undefined) delete process.env.CANVAKIT_RENDERER
    else process.env.CANVAKIT_RENDERER = prev
  })

  it("an injected renderer wins over everything", () => {
    const injected = fakeRenderer()
    process.env.CANVAKIT_RENDERER = "puppeteer" // would otherwise throw
    expect(resolveRenderer({ renderer: injected })).toBe(injected)
  })

  it("defaults to a local system-Chrome renderer (toPdf/toPng present)", () => {
    delete process.env.CANVAKIT_RENDERER
    const r = resolveRenderer()
    expect(typeof r.toPdf).toBe("function")
    expect(typeof r.toPng).toBe("function")
  })

  it("throws for an unbundled engine with no injection", () => {
    process.env.CANVAKIT_RENDERER = "puppeteer"
    expect(() => resolveRenderer()).toThrow(/does not\s+bundle|adapter/i)
  })

  it("the env knob threads through exportHtml (pdf with no injection throws)", async () => {
    process.env.CANVAKIT_RENDERER = "playwright"
    await expect(exportHtml("<h1>x</h1>", { format: "pdf" })).rejects.toThrow(
      /playwright/i
    )
  })
})

describe("exportCanvas — render via @canvakit/core then export", () => {
  it("renders an inline template and exports the HTML", async () => {
    const template = [
      "---",
      "template: true",
      "---",
      "<h1>{{title}}</h1><p>{{body}}</p>",
    ].join("\n")

    const a = await exportCanvas(
      { template, variables: { title: "Q2", body: "hello" } },
      { format: "html", name: "brief" }
    )
    const out = a.bytes.toString("utf8")
    expect(out).toContain("<h1>Q2</h1>")
    expect(out).toContain("<p>hello</p>")
    expect(a.filename).toBe("brief.html")
    expect(Array.isArray(a.warnings)).toBe(true)
  })
})
