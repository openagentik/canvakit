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
`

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
})
