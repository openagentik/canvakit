import { describe, it, expect } from "vitest"
import { titleize, autoCoverHtml, resolveCover } from "./cover.js"

describe("titleize", () => {
  it("turns a slug into a title", () => {
    expect(titleize("q2-board-deck")).toBe("Q2 Board Deck")
    expect(titleize("annual_report_2026")).toBe("Annual Report 2026")
  })
  it("collapses whitespace and trims", () => {
    expect(titleize("  hello   world  ")).toBe("Hello World")
  })
  it("falls back to 'Document' for an empty name", () => {
    expect(titleize("")).toBe("Document")
    expect(titleize("---")).toBe("Document")
  })
})

describe("autoCoverHtml", () => {
  it("embeds the titleized name", () => {
    const html = autoCoverHtml("q2-brief")
    expect(html).toContain("Q2 Brief")
    expect(html).toContain("<!doctype html>")
  })
  it("includes a subtitle when given", () => {
    expect(autoCoverHtml("brief", "Acme · 2026")).toContain("Acme · 2026")
  })
  it("omits the subtitle block when absent", () => {
    expect(autoCoverHtml("brief")).not.toContain("<p")
  })
  it("escapes HTML in the subtitle (verbatim) and the title (after titleize)", () => {
    // Subtitle is not titleized — full character-for-character escape.
    const html = autoCoverHtml("brief", 'a<b>&"c')
    expect(html).toContain("a&lt;b&gt;&amp;&quot;c")
    expect(html).not.toContain("<b>")
    // Title is escaped too (titleize may change case, so assert the entities).
    const t = autoCoverHtml("x<y&z")
    expect(t).toContain("&lt;")
    expect(t).toContain("&amp;")
    expect(t).not.toContain("<y")
  })
})

describe("resolveCover", () => {
  it("returns a string cover verbatim", () => {
    expect(resolveCover("<div>cover</div>", "x")).toBe("<div>cover</div>")
  })
  it("auto-generates a cover for `true`", () => {
    const out = resolveCover(true, "q2-brief", "Acme")
    expect(out).toContain("Q2 Brief")
    expect(out).toContain("Acme")
  })
  it("returns undefined for false / omitted", () => {
    expect(resolveCover(false, "x")).toBeUndefined()
    expect(resolveCover(undefined, "x")).toBeUndefined()
  })
})
