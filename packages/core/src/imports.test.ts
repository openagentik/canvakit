import { afterEach, describe, expect, it } from "vitest"
import { _clearToolRegistry, registerTool } from "./registry.js"
import { render } from "./render.js"
import type { FilesystemEntry, FilesystemLike } from "./filesystem.js"

afterEach(() => _clearToolRegistry())

function memoryFs(files: Record<string, string>): FilesystemLike {
  const has = (p: string) =>
    Object.prototype.hasOwnProperty.call(files, p.replace(/^\/+/, ""))
  const normalize = (p: string) => p.replace(/^\/+/, "")
  return {
    async readFile(path) {
      const key = normalize(path)
      if (!has(path)) throw new Error(`ENOENT: ${key}`)
      return files[key]!
    },
    async exists(path) {
      return has(path)
    },
    async writeFile() {},
    async readdir(path): Promise<FilesystemEntry[]> {
      const root = normalize(path)
      const prefix = root === "" ? "" : `${root}/`
      return Object.keys(files)
        .filter(p => p.startsWith(prefix))
        .map(p => ({ name: p.slice(prefix.length), type: "file" as const }))
    },
  }
}

describe("imports (composable canvases)", () => {
  it("renders a child canvas and exposes its body under imports.<name>", async () => {
    const fs = memoryFs({
      "parts/header.canvakit.html": `---
template: true
name: header
version: 1.0.0
variables: { title: "Default" }
---
<h1>{{title}}</h1>
`,
    })
    const parent = `---
template: true
imports:
  header: { template: "parts/header.canvakit.html", variables: { title: "From parent" } }
---
<section>
{{{imports.header}}}
<p>body</p>
</section>
`
    const result = await render({ template: parent, filesystem: fs })
    expect(result.warnings).toEqual([])
    expect(result.body).toContain("<h1>From parent</h1>")
    expect(result.body).toContain("<p>body</p>")
  })

  it("each import resolves its own sources (isolation)", async () => {
    registerTool("mrr", async () => ({ amount: 42000 }))
    registerTool("flights", async () => ({ count: 3 }))
    const fs = memoryFs({
      "widgets/mrr.canvakit.html": `---
template: true
sources: { stats: { kind: tool, ref: mrr } }
---
<div class="card">MRR {{stats.amount}}</div>
`,
      "widgets/flights.canvakit.html": `---
template: true
sources: { stats: { kind: tool, ref: flights } }
---
<div class="card">Flights {{stats.count}}</div>
`,
    })
    const parent = `---
template: true
imports:
  mrr:     { template: "widgets/mrr.canvakit.html" }
  flights: { template: "widgets/flights.canvakit.html" }
---
{{{imports.mrr}}}
{{{imports.flights}}}
`
    const result = await render({ template: parent, filesystem: fs })
    expect(result.body).toContain("MRR 42000")
    expect(result.body).toContain("Flights 3")
    // Per-source status rolls up under "<importName>.<sourceName>"
    expect(result.statuses["mrr.stats"]?.status).toBe("ok")
    expect(result.statuses["flights.stats"]?.status).toBe("ok")
  })

  it("child template variable defaults apply; caller variables override", async () => {
    const fs = memoryFs({
      "parts/card.canvakit.html": `---
template: true
variables: { tone: "neutral", title: "fallback" }
---
<div data-tone="{{tone}}">{{title}}</div>
`,
    })
    const parent = `---
template: true
imports:
  card: { template: "parts/card.canvakit.html", variables: { title: "override" } }
---
{{{imports.card}}}
`
    const result = await render({ template: parent, filesystem: fs })
    expect(result.body).toContain('data-tone="neutral"')
    expect(result.body).toContain(">override<")
  })

  it("parent variables do NOT leak into imports (scope isolation)", async () => {
    const fs = memoryFs({
      "parts/leak-check.canvakit.html": `---
template: true
---
<p>parent-scope-secret: {{secret}}</p>
`,
    })
    const parent = `---
template: true
variables: { secret: "parent-only" }
imports:
  child: { template: "parts/leak-check.canvakit.html" }
---
{{{imports.child}}}
`
    const result = await render({ template: parent, filesystem: fs })
    expect(result.body).toContain("parent-scope-secret: ") // empty substitution
    expect(result.body).not.toContain("parent-only")
  })

  it("missing imported template surfaces a warning, renders empty", async () => {
    const fs = memoryFs({})
    const parent = `---
template: true
imports:
  ghost: { template: "parts/ghost.canvakit.html" }
---
[{{{imports.ghost}}}]
`
    const result = await render({ template: parent, filesystem: fs })
    expect(result.body).toContain("[]")
    expect(result.warnings.some(w => /cannot read parts\/ghost/.test(w))).toBe(
      true
    )
  })

  it("a missing declared file source in an IMPORTED sub-template degrades (warns, no crash) — the loud throw is primary-render-only", async () => {
    const fs = memoryFs({
      "parts/card.canvakit.html": `---
template: true
sources:
  cv: { kind: file, path: "missing.json" }
---
<h1>{{cv.name}}</h1>
`,
    })
    const parent = `---
template: true
imports:
  card: { template: "parts/card.canvakit.html" }
---
[{{{imports.card}}}]
`
    // Must NOT throw/crash the whole composed render — the sub-template's
    // missing source degrades to a blank import + warning, same as a
    // cycle/depth/read-error.
    const result = await render({ template: parent, filesystem: fs })
    expect(result.body).toContain("[]")
    expect(
      result.warnings.some(w =>
        /import "card".*data source "cv".*did not resolve/.test(w)
      )
    ).toBe(true)
  })

  it("a missing declared file source in the TOP-LEVEL/primary render still throws loudly", async () => {
    const template = `---
template: true
sources:
  cv: { kind: file, path: "missing.json" }
---
<h1>{{cv.name}}</h1>
`
    await expect(
      render({ template, filesystem: memoryFs({}) })
    ).rejects.toThrow(/data source "cv" .*did not resolve/)
  })

  it("a two-level import chain (grandchild missing source) still degrades without crashing", async () => {
    const fs = memoryFs({
      "parts/child.canvakit.html": `---
template: true
imports:
  grandchild: { template: "grandchild.canvakit.html" }
---
child[{{{imports.grandchild}}}]
`,
      "parts/grandchild.canvakit.html": `---
template: true
sources:
  cv: { kind: file, path: "missing.json" }
---
<h1>{{cv.name}}</h1>
`,
    })
    const parent = `---
template: true
imports:
  child: { template: "parts/child.canvakit.html" }
---
[{{{imports.child}}}]
`
    const result = await render({ template: parent, filesystem: fs })
    expect(result.body).toContain("child[]")
    expect(result.body.startsWith("[child[")).toBe(true)
    expect(
      result.warnings.some(w =>
        /import child:.*import "grandchild".*did not resolve/.test(w)
      )
    ).toBe(true)
  })

  it("detects direct cycles — A imports A", async () => {
    const fs = memoryFs({
      "a.canvakit.html": `---
template: true
imports:
  self: { template: "a.canvakit.html" }
---
[{{{imports.self}}}]
`,
    })
    const result = await render({
      template: await fs
        .readFile("a.canvakit.html")
        .then(v => (typeof v === "string" ? v : new TextDecoder().decode(v))),
      templatePath: "a.canvakit.html",
      filesystem: fs,
    })
    expect(result.warnings.some(w => /cycle detected/.test(w))).toBe(true)
  })

  it("detects indirect cycles — A imports B imports A", async () => {
    const fs = memoryFs({
      "a.canvakit.html": `---
template: true
imports:
  b: { template: "b.canvakit.html" }
---
A[{{{imports.b}}}]
`,
      "b.canvakit.html": `---
template: true
imports:
  a: { template: "a.canvakit.html" }
---
B[{{{imports.a}}}]
`,
    })
    const result = await render({
      template: await fs
        .readFile("a.canvakit.html")
        .then(v => (typeof v === "string" ? v : new TextDecoder().decode(v))),
      templatePath: "a.canvakit.html",
      filesystem: fs,
    })
    // The render completes; somewhere in the chain a cycle warning
    // appears (via the "import … : cycle detected" rollup).
    expect(result.warnings.some(w => /cycle detected/.test(w))).toBe(true)
    expect(result.body.startsWith("A[")).toBe(true)
  })

  it("resolves import + kind:file paths RELATIVE to the importing template's dir", async () => {
    const fs = memoryFs({
      "sections/a.canvakit.html": `---
template: true
sources:
  note: { kind: file, path: "note.md" }
imports:
  sib: { template: "b.canvakit.html" }
---
A[{{{imports.sib}}}]<i>{{note.title}}</i>
`,
      "sections/b.canvakit.html": `---
template: true
---
B-body
`,
      "sections/note.md": `---
title: Sibling note
---
`,
    })
    const result = await render({
      template: await fs
        .readFile("sections/a.canvakit.html")
        .then(v => (typeof v === "string" ? v : new TextDecoder().decode(v))),
      templatePath: "sections/a.canvakit.html",
      filesystem: fs,
    })
    // Bare sibling names resolve within sections/, not from the fs root.
    expect(result.warnings).toEqual([])
    expect(result.body).toContain("A[B-body\n]")
    expect(result.body).toContain("<i>Sibling note</i>")
  })

  it("an absolute `/x` import path stays fs-root-relative (baseDir ignored)", async () => {
    const fs = memoryFs({
      "sections/a.canvakit.html": `---
template: true
imports:
  root: { template: "/shared/header.canvakit.html" }
---
[{{{imports.root}}}]
`,
      "shared/header.canvakit.html": `---
template: true
---
ROOT-HEADER
`,
    })
    const result = await render({
      template: await fs
        .readFile("sections/a.canvakit.html")
        .then(v => (typeof v === "string" ? v : new TextDecoder().decode(v))),
      templatePath: "sections/a.canvakit.html",
      filesystem: fs,
    })
    expect(result.warnings).toEqual([])
    expect(result.body).toContain("ROOT-HEADER")
  })

  it("propagates extensions into imports (designkit themes children)", async () => {
    const fs = memoryFs({
      "parts/child.canvakit.html": `---
template: true
---
<p>{{$fromParentExt}}</p>
`,
    })
    const parent = `---
template: true
imports:
  child: { template: "parts/child.canvakit.html" }
---
{{{imports.child}}}
`
    const result = await render({
      template: parent,
      filesystem: fs,
      extensions: [
        () => ({ contextAdditions: { $fromParentExt: "extension-attached" } }),
      ],
    })
    expect(result.body).toContain("<p>extension-attached</p>")
  })
})
