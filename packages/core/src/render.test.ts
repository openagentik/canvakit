import { afterEach, describe, expect, it } from "vitest"
import {
  _clearToolRegistry,
  createToolRegistry,
  registerTool,
} from "./registry.js"
import { render } from "./render.js"
import { safeJsonForScriptEmbed } from "./safe-json.js"
import type { FilesystemEntry, FilesystemLike } from "./filesystem.js"

afterEach(() => _clearToolRegistry())

/**
 * Tiny in-memory filesystem for tests. Keys in `files` are absolute-ish
 * paths; `readdir(root, { recursive: true })` returns relative names.
 */
function memoryFs(files: Record<string, string>): FilesystemLike {
  const has = (p: string) =>
    Object.prototype.hasOwnProperty.call(files, normalize(p))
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
    async writeFile() {
      /* noop */
    },
    async readdir(path, opts): Promise<FilesystemEntry[]> {
      const root = normalize(path)
      const prefix = root === "" ? "" : `${root}/`
      const out: FilesystemEntry[] = []
      for (const p of Object.keys(files)) {
        if (!p.startsWith(prefix)) continue
        const rel = p.slice(prefix.length)
        if (!opts?.recursive && rel.includes("/")) continue
        out.push({ name: rel, type: "file" })
      }
      return out
    },
  }
}

describe("render (end-to-end)", () => {
  it("throws on a declared file source whose file is missing (no silent blank render)", async () => {
    const template = `---
template: true
name: cv
version: 1.0.0
sources:
  cv:
    kind: file
    path: data/missing.json
---
<h1>{{cv.name}}</h1>
`
    // The file source is declared but the file does not exist — this must be a
    // LOUD failure, not a silently-blank {{cv.*}} render.
    await expect(
      render({ template, filesystem: memoryFs({}) })
    ).rejects.toThrow(/data source "cv" .*did not resolve/)
  })

  it("still renders when the declared file source exists", async () => {
    const template = `---
template: true
name: cv
version: 1.0.0
sources:
  cv:
    kind: file
    path: data/cv.json
---
<h1>{{cv.name}}</h1>
`
    const fs = memoryFs({ "data/cv.json": JSON.stringify({ name: "Jérémy André" }) })
    const result = await render({ template, filesystem: fs })
    expect(result.statuses.cv?.status).toBe("ok")
    expect(result.body).toContain("<h1>Jérémy André</h1>")
  })

  it("renders a template with tool + static + file sources", async () => {
    registerTool("searchFlights", async (_ref, params) => {
      return { flights: [{ airline: "AF", price: "$420" }], params }
    })

    const fs = memoryFs({
      "plans/q2.md": "---\ntitle: Q2 Plan\n---\nBody of the plan",
    })

    const template = `---
template: true
name: dashboard
version: 1.0.0
sources:
  flights:
    kind: tool
    ref: searchFlights
    params: { origin: LHR, destination: JFK }
  roadmap:
    kind: file
    path: plans/q2.md
  header:
    kind: static
    value: Welcome back
---
<h1>{{header}} — {{roadmap.title}}</h1>
<ul>{{#flights.flights}}<li>{{airline}} {{price}}</li>{{/flights.flights}}</ul>
`

    const result = await render({ template, filesystem: fs })
    expect(result.warnings).toEqual([])
    expect(result.statuses.flights?.status).toBe("ok")
    expect(result.statuses.roadmap?.status).toBe("ok")
    expect(result.statuses.header?.status).toBe("ok")
    expect(result.body).toContain("<h1>Welcome back — Q2 Plan</h1>")
    expect(result.body).toContain("<li>AF $420</li>")
  })

  it("resolves ALL FOUR v1 source kinds in one render (static + tool + file + query)", async () => {
    registerTool("mrr.current", async () => ({ value: 4200 }))
    const fs = memoryFs({
      "notes/intro.md": "---\ntitle: Intro\n---\nhello",
      "posts/a.md": "---\ntitle: Alpha\n---\nbody a",
      "posts/b.md": "---\ntitle: Beta\n---\nbody b",
    })
    const template = `---
template: true
name: all-sources
version: 1.0.0
sources:
  banner: { kind: static, value: Quarterly review }
  mrr: { kind: tool, ref: mrr.current }
  intro: { kind: file, path: notes/intro.md }
  posts: { kind: query, include: posts/*.md }
---
<h1>{{banner}}</h1>
<p>MRR {{mrr.value}} — {{intro.title}}</p>
<ul>{{#posts}}<li>{{data.title}}</li>{{/posts}}</ul>
`
    const result = await render({ template, filesystem: fs })
    expect(result.warnings).toEqual([])
    for (const k of ["banner", "mrr", "intro", "posts"]) {
      expect(result.statuses[k]?.status).toBe("ok")
    }
    expect(result.body).toContain("<h1>Quarterly review</h1>")
    expect(result.body).toContain("MRR 4200 — Intro")
    expect(result.body).toContain("<li>Alpha</li>")
    expect(result.body).toContain("<li>Beta</li>")
  })

  it("surfaces missing status when a tool ref has no resolver", async () => {
    const template = `---
template: true
sources:
  x: { kind: tool, ref: notRegistered }
---
<p>{{x}}</p>
`
    const result = await render({ template, filesystem: memoryFs({}) })
    expect(result.statuses.x?.status).toBe("missing")
  })

  it("warns when body references undeclared identifiers", async () => {
    const template = `---
template: true
---
<h1>{{doc.title}}</h1>
<article>{{{doc.$body}}}</article>
`
    const result = await render({ template, filesystem: memoryFs({}) })
    expect(
      result.warnings.some(w =>
        /body references undeclared identifier\(s\):.*\bdoc\b/.test(w)
      )
    ).toBe(true)
  })

  it("does NOT warn when references match declared sources or variables", async () => {
    registerTool("srcA", async () => ({ title: "ok" }))
    const template = `---
template: true
variables: { period: last-30d }
sources: { srcA: { kind: tool, ref: srcA } }
---
{{srcA.title}} {{period}} {{renderedAt}} {{$meta.templatePath}}
`
    const result = await render({ template, filesystem: memoryFs({}) })
    expect(result.warnings.some(w => /undeclared identifier/.test(w))).toBe(
      false
    )
  })

  it("does NOT warn about references inside a section block", async () => {
    registerTool("tasks", async () => [{ title: "a" }, { title: "b" }])
    const template = `---
template: true
sources: { tasks: { kind: tool, ref: tasks } }
---
{{#tasks}}<li>{{title}}</li>{{/tasks}}
`
    const result = await render({ template, filesystem: memoryFs({}) })
    expect(result.warnings.some(w => /undeclared identifier/.test(w))).toBe(
      false
    )
  })

  it("resolved sources override variable defaults (collision warning)", async () => {
    registerTool("srcA", async () => "from-source")
    const template = `---
template: true
variables: { srcA: from-variables }
sources: { srcA: { kind: tool, ref: srcA } }
---
{{srcA}}
`
    const result = await render({ template, filesystem: memoryFs({}) })
    expect(result.body.trim()).toBe("from-source")
    expect(result.warnings.some(w => /shadowed by sources/.test(w))).toBe(true)
  })

  it("warns when a source/variable name shadows a built-in context root", async () => {
    const template = `---
template: true
variables: { _data: mine }
sources: { $meta: { kind: static, value: x } }
---
{{_data}}
`
    const result = await render({ template, filesystem: memoryFs({}) })
    expect(
      result.warnings.some(w => /shadow built-in context roots/.test(w))
    ).toBe(true)
  })

  it("warns when a kind:query source matches 0 files (empty, not missing)", async () => {
    const template = `---
template: true
sources: { posts: { kind: query, include: posts/*.md } }
---
{{#posts}}{{data.title}}{{/posts}}
`
    const result = await render({ template, filesystem: memoryFs({}) })
    expect(result.statuses.posts?.status).toBe("ok")
    expect(result.warnings.some(w => /matched 0 files/.test(w))).toBe(true)
  })

  it("caller variables override template defaults but lose to sources", async () => {
    registerTool("srcA", async () => "from-source")
    const template = `---
template: true
variables: { a: default-a, b: default-b }
sources: { a: { kind: tool, ref: srcA } }
---
a={{a}} b={{b}}
`
    const result = await render({
      template,
      filesystem: memoryFs({}),
      variables: { b: "from-caller" },
    })
    expect(result.body.trim()).toBe("a=from-source b=from-caller")
  })

  it("attaches $meta with renderedAt/templatePath/renderedFrom/instanceSlug", async () => {
    // Triple-brace because Mustache's default escape turns `/` into `&#x2F;` —
    // templates that embed paths opt into raw via `{{{ }}}` by convention.
    const template = `---
template: true
---
<p>{{{$meta.templatePath}}} / {{{$meta.renderedFrom}}} / {{{$meta.instanceSlug}}}</p>
`
    const result = await render({
      template,
      templatePath: "canvases/_templates/foo.html",
      renderedFrom: "foo-label",
      instanceSlug: "foo-instance",
      filesystem: memoryFs({}),
    })
    expect(result.body).toContain(
      "canvases/_templates/foo.html / foo-label / foo-instance"
    )
    expect(result.meta.renderedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it("context extensions can add roots and transform the body", async () => {
    const template = `---
template: true
---
<p>ok</p>
`
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [
        () => ({
          contextAdditions: { $design: { colors: { primary: "#abc" } } },
          transformBody: body =>
            `<style>:root{--color-primary:#abc}</style>\n${body}`,
        }),
      ],
    })
    expect(result.body).toContain("<style>:root{--color-primary:#abc}</style>")
    expect(result.body).toContain("<p>ok</p>")
  })

  it("query source walks markdown set, filters, and projects", async () => {
    const fs = memoryFs({
      "tasks/a.md": "---\ntitle: A\nstatus: todo\n---\nbody",
      "tasks/b.md": "---\ntitle: B\nstatus: done\n---\nbody",
      "tasks/c.md": "---\ntitle: C\nstatus: todo\n---\nbody",
    })
    const template = `---
template: true
sources:
  tasks:
    kind: query
    include: tasks/**/*.md
    where: { status: todo }
    fields: [title]
---
{{#tasks}}<li>{{data.title}}</li>{{/tasks}}
`
    const result = await render({ template, filesystem: fs })
    expect(result.statuses.tasks?.status).toBe("ok")
    expect(result.body).toContain("<li>A</li>")
    expect(result.body).toContain("<li>C</li>")
    expect(result.body).not.toContain("<li>B</li>")
  })

  it("csv file source parses to { columns, rows } shape", async () => {
    const fs = memoryFs({
      "pricing.csv": "plan,price\npro,$99\nteam,$399\n",
    })
    const template = `---
template: true
sources:
  pricing: { kind: file, path: pricing.csv }
---
{{#pricing.rows}}<tr><td>{{plan}}</td><td>{{price}}</td></tr>{{/pricing.rows}}
`
    const result = await render({ template, filesystem: fs })
    expect(result.body).toContain("<tr><td>pro</td><td>$99</td></tr>")
    expect(result.body).toContain("<tr><td>team</td><td>$399</td></tr>")
  })

  it("_data rehydration escapes </script> sequences in string values", async () => {
    registerTool("hostile", async () => ({
      label: "ends </script> badly",
    }))
    const template = `---
template: true
sources: { hostile: { kind: tool, ref: hostile } }
---
<script id="canvas-data" type="application/json">{{{_data}}}</script>
`
    const result = await render({ template, filesystem: memoryFs({}) })
    // The hazardous raw sequence never appears in the output.
    expect(result.body).not.toMatch(/ends <\/script> badly/)
    // The unicode-escaped form does.
    expect(result.body).toContain("\\u003c/script>")
  })
})

describe("render with per-call toolRegistry", () => {
  it("resolves tool refs through the per-call registry, not the global", async () => {
    // Same ref in both registries — the per-call one wins.
    registerTool("greeter", async () => "from-global")
    const reg = createToolRegistry()
    reg.register("greeter", async () => "from-instance")

    const template = `---
template: true
sources: { v: { kind: tool, ref: greeter } }
---
{{v}}
`
    const result = await render({
      template,
      filesystem: {
        readFile: async () => "",
        writeFile: async () => {},
        exists: async () => false,
        readdir: async () => [],
      },
      toolRegistry: reg,
    })
    expect(result.body.trim()).toBe("from-instance")
  })

  it("falls back to the global default when no per-call registry is supplied", async () => {
    registerTool("greeter2", async () => "from-global")
    const template = `---
template: true
sources: { v: { kind: tool, ref: greeter2 } }
---
{{v}}
`
    const result = await render({
      template,
      filesystem: {
        readFile: async () => "",
        writeFile: async () => {},
        exists: async () => false,
        readdir: async () => [],
      },
    })
    expect(result.body.trim()).toBe("from-global")
  })

  it("a per-call registry that lacks a ref does NOT fall through to the global", async () => {
    // When the caller wires a registry, that's the *only* surface
    // resolved against — no implicit blend with the singleton.
    registerTool("only-in-global", async () => "from-global")
    const reg = createToolRegistry()
    const template = `---
template: true
sources: { v: { kind: tool, ref: only-in-global } }
---
{{v}}
`
    const result = await render({
      template,
      filesystem: {
        readFile: async () => "",
        writeFile: async () => {},
        exists: async () => false,
        readdir: async () => [],
      },
      toolRegistry: reg,
    })
    expect(result.statuses.v?.status).toBe("missing")
  })
})

describe("safeJsonForScriptEmbed", () => {
  it("escapes `<` in string values to \\u003c", () => {
    const out = safeJsonForScriptEmbed({ s: "</script>" })
    expect(out).toBe('{"s":"\\u003c/script>"}')
  })

  it("cyclic contexts degrade to {}", () => {
    const a: Record<string, unknown> = {}
    a.self = a
    expect(safeJsonForScriptEmbed(a)).toBe("{}")
  })
})
