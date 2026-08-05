/**
 * htmlToEmail — the email-safe `email-html` projection. Asserts `<style>`-block
 * rules are inlined onto the elements they match and the now-redundant `<style>`
 * tags are gone.
 */

import { describe, it, expect } from "vitest"

import { htmlToEmail, exportHtml } from "./index.js"

describe("htmlToEmail", () => {
  it("inlines a <style> rule onto the matching element", () => {
    const out = htmlToEmail(
      "<html><head><style>p{color:red}</style></head><body><p>hi</p></body></html>"
    )
    expect(out).toContain('style="color: red')
    expect(out).not.toContain("<style")
  })
})

describe("exportHtml — email-html format", () => {
  it("produces a .html artifact with inlined styles", async () => {
    const a = await exportHtml(
      "<html><head><style>p{color:red}</style></head><body><p>hi</p></body></html>",
      { format: "email-html", name: "newsletter" }
    )
    expect(a.format).toBe("email-html")
    expect(a.filename).toBe("newsletter.html")
    expect(a.mime).toMatch(/html/)
    const html = a.bytes.toString("utf8")
    expect(html).toContain('style="color: red')
    expect(html).not.toContain("<style")
  })
})
