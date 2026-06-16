/**
 * renderDocumentPdf's heading-to-page text matching. The full render needs
 * Chrome, but the fragile part is the pure match key: a TOC label carries the
 * HTML entities a markdown renderer escaped (`&#39;`), while the rendered PDF
 * shows the glyph. Both sides must collapse to the SAME key or the heading's
 * page can never be located (and its TOC link goes unstamped).
 */

import { describe, it, expect } from "vitest"
import { matchKey } from "./index.js"

describe("matchKey — heading match key", () => {
  it("decodes escaped entities so the label matches the rendered glyph", () => {
    // marked escapes the apostrophe in a heading; the PDF shows a real one.
    const label = "6. Designing for Safety: What &#39;Responsible&#39; Means"
    const rendered = "6. Designing for Safety: What ’Responsible’ Means"
    expect(matchKey(label)).toBe(matchKey(rendered))
    // and the digits from &#39; must NOT leak into the key
    expect(matchKey(label)).not.toContain("39")
    expect(matchKey(label)).toBe("6designingforsafetywhatresponsiblemeans")
  })

  it("handles named + hex entities and ampersands", () => {
    expect(matchKey("Law &amp; Order")).toBe("laworder")
    expect(matchKey("A &quot;quote&quot;")).toBe(matchKey('A "quote"'))
    expect(matchKey("caf&#xe9;")).toBe(matchKey("café"))
  })

  it("is whitespace/punctuation/case insensitive", () => {
    expect(matchKey("  The   Landscape:  Who Uses It  ")).toBe(
      matchKey("the landscape — who uses it")
    )
  })
})
