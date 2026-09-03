/**
 * `canvakit export` — asserts the command renders a template's `file` source
 * from disk and writes an `html` artifact (no headless Chrome needed for the
 * html format), that `--data` swaps the bound data file, and that `--var`
 * overrides reach the body. Uses an isolated `mkdtemp` scratch dir.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { runExport } from "../export.js"

const TEMPLATE = `---
template: true
name: card
version: 1.0.0
variables:
  badge: ""
sources:
  data:
    kind: file
    path: "en.json"
---
<h1>{{data.title}}</h1>
{{#badge}}<span class="badge">{{badge}}</span>{{/badge}}
{{#photo}}<img src="{{photo}}" />{{/photo}}
`

// A minimal valid 1x1 transparent PNG (67 bytes), used to exercise real
// file-path → base64 resolution without depending on a real asset file.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAAA1BMVEX/AAAlmMK5AAAAAXRSTlM" +
    "AQObYZgAAAApJREFUCNdjYAAAAAIAAeIhvDMAAAAASUVORK5CYII=",
  "base64"
)

/** Undo the mustache renderer's HTML-entity escaping of `/` and `=` so a
 * base64 data-URI substring check doesn't need to hardcode the entities. */
function unescapeHtml(html: string): string {
  return html.replace(/&#x2F;/g, "/").replace(/&#x3D;/g, "=")
}

describe("canvakit export", () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "export-cli-test-"))
    writeFileSync(join(dir, "card.canvakit.html"), TEMPLATE)
    writeFileSync(join(dir, "en.json"), JSON.stringify({ title: "Hello" }))
    writeFileSync(join(dir, "fr.json"), JSON.stringify({ title: "Bonjour" }))
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })

  it("renders the file source and writes an html artifact", async () => {
    const out = join(dir, "out.html")
    const code = await runExport("card.canvakit.html", {
      vars: [],
      output: out,
      format: "html",
      cwd: dir,
    })
    expect(code).toBe(0)
    expect(readFileSync(out, "utf-8")).toContain("<h1>Hello</h1>")
  })

  it("--data swaps the bound data file", async () => {
    const out = join(dir, "fr.html")
    const code = await runExport("card.canvakit.html", {
      vars: [],
      output: out,
      format: "html",
      data: "fr.json",
      cwd: dir,
    })
    expect(code).toBe(0)
    expect(readFileSync(out, "utf-8")).toContain("<h1>Bonjour</h1>")
  })

  it("--data with an absolute path outside the template's directory tree resolves the real file", async () => {
    // Regression test: `kind: file` source paths are workspace-root-relative
    // (root = `cwd`), so an OS-absolute `--data` value used to get silently
    // re-rooted under `cwd` — this file, living entirely outside `dir`, would
    // never resolve ("file not found or unreadable") even though it exists
    // and is readable. `--data` now bypasses the sandboxed workspace
    // filesystem for absolute paths and reads the real file directly.
    const outsideDir = mkdtempSync(join(tmpdir(), "export-cli-outside-"))
    try {
      const outsideData = join(outsideDir, "outside.json")
      writeFileSync(outsideData, JSON.stringify({ title: "Outside" }))
      const out = join(dir, "outside.html")
      const code = await runExport("card.canvakit.html", {
        vars: [],
        output: out,
        format: "html",
        data: outsideData,
        cwd: dir,
      })
      expect(code).toBe(0)
      expect(readFileSync(out, "utf-8")).toContain("<h1>Outside</h1>")
    } finally {
      rmSync(outsideDir, { recursive: true, force: true })
    }
  })

  it("--var overrides reach the body", async () => {
    const out = join(dir, "badge.html")
    const code = await runExport("card.canvakit.html", {
      vars: ["badge=NEW"],
      output: out,
      format: "html",
      cwd: dir,
    })
    expect(code).toBe(0)
    expect(readFileSync(out, "utf-8")).toContain('class="badge">NEW<')
  })

  it("requires --output for binary formats", async () => {
    const code = await runExport("card.canvakit.html", {
      vars: [],
      format: "pdf",
      cwd: dir,
    })
    expect(code).toBe(1)
  })

  it("--photo with a data-URI passes through unchanged", async () => {
    const out = join(dir, "photo-dataurl.html")
    const code = await runExport("card.canvakit.html", {
      vars: [],
      output: out,
      format: "html",
      photo: "data:image/png;base64,AAAA",
      cwd: dir,
    })
    expect(code).toBe(0)
    // The mustache renderer HTML-escapes `/` and `=` in interpolated attribute
    // values, so compare against the decoded output rather than a raw string.
    expect(unescapeHtml(readFileSync(out, "utf-8"))).toContain(
      'src="data:image/png;base64,AAAA"'
    )
  })

  it("--photo with a real file path resolves to an embedded base64 data-URI", async () => {
    writeFileSync(join(dir, "headshot.png"), TINY_PNG)
    const out = join(dir, "photo-path.html")
    const code = await runExport("card.canvakit.html", {
      vars: [],
      output: out,
      format: "html",
      photo: "headshot.png",
      cwd: dir,
    })
    expect(code).toBe(0)
    expect(unescapeHtml(readFileSync(out, "utf-8"))).toContain(
      `src="data:image/png;base64,${TINY_PNG.toString("base64")}"`
    )
  })

  it("--photo with a nonexistent file path fails loudly", async () => {
    const code = await runExport("card.canvakit.html", {
      vars: [],
      output: join(dir, "photo-missing.html"),
      format: "html",
      photo: "does-not-exist.png",
      cwd: dir,
    })
    expect(code).toBe(1)
  })
})
