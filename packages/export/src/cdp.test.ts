/**
 * The pure header/footer slot compiler. The renderer itself spawns Chrome, but
 * the template HTML it feeds Chrome is pure string-building worth pinning —
 * string-vs-slot placement and how page numbers compose into a slot.
 * (Imported from ./cdp.js directly — not part of the package's public surface.)
 */

import { describe, it, expect } from "vitest"
import { slotsTemplate } from "./cdp.js"

describe("slotsTemplate — header/footer slots", () => {
  it("nothing in, empty template out", () => {
    expect(slotsTemplate(undefined, false, "right", "left")).toBe("<div></div>")
  })

  it("a string lands in the given default slot", () => {
    const out = slotsTemplate("Title", false, "right", "left")
    expect(out).toContain("Title")
    // left cell is left-aligned; no page-number spans
    expect(out).toContain('text-align:left;">Title')
    expect(out).not.toContain("pageNumber")
  })

  it("object form places content per slot", () => {
    const out = slotsTemplate(
      { left: "L", center: "C", right: "R" },
      false,
      "right",
      "left"
    )
    expect(out).toContain('text-align:left;">L')
    expect(out).toContain('text-align:center;">C')
    expect(out).toContain('text-align:right;">R')
  })

  it("page numbers land in their slot when it's empty", () => {
    const out = slotsTemplate({ left: "Footer" }, true, "right", "left")
    expect(out).toContain('text-align:left;">Footer')
    expect(out).toMatch(/text-align:right;">.*class="pageNumber"/)
  })

  it("page numbers COMPOSE (append) into an occupied slot", () => {
    const out = slotsTemplate({ right: "v2.0" }, true, "right", "left")
    // the existing content stays AND the page-number span follows it
    expect(out).toMatch(/v2\.0\s+<span[^>]*>.*class="pageNumber"/)
  })

  it("a bare string footer with page numbers = left text + right numbers", () => {
    const out = slotsTemplate("Confidential", true, "right", "left")
    expect(out).toContain('text-align:left;">Confidential')
    expect(out).toMatch(/text-align:right;">.*totalPages/)
  })
})
