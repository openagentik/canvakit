import { describe, expect, it } from "vitest"
import { parseTemplate, refreshEveryToMs } from "./frontmatter.js"

describe("parseTemplate", () => {
  it("parses a minimal canvakit template", () => {
    const raw = `---
template: true
name: hello
version: 1.0.0
variables: { title: "hi" }
---
<h1>{{title}}</h1>
`
    const { template, warnings } = parseTemplate(raw, "hello.canvakit.html")
    expect(warnings).toEqual([])
    expect(template).not.toBeNull()
    expect(template?.frontmatter.template).toBe(true)
    expect(template?.frontmatter.name).toBe("hello")
    expect(template?.frontmatter.version).toBe("1.0.0")
    expect(template?.frontmatter.variables).toEqual({ title: "hi" })
    expect(template?.body.trim()).toBe("<h1>{{title}}</h1>")
  })

  it("warns when template: true marker is missing but keeps parsing", () => {
    const raw = `---
name: no-marker
---
body
`
    const { template, warnings } = parseTemplate(raw, "foo.html")
    expect(template).not.toBeNull()
    expect(warnings.some(w => /missing `template: true`/.test(w))).toBe(true)
  })

  it("coerces YAML-list variables into a flat map", () => {
    const raw = `---
template: true
variables:
  - title: list-form
  - period: Q2
---
body
`
    const { template, warnings } = parseTemplate(raw)
    expect(template?.frontmatter.variables).toEqual({
      title: "list-form",
      period: "Q2",
    })
    expect(warnings.some(w => /YAML list/.test(w))).toBe(true)
  })

  it("accepts valid refreshEvery values", () => {
    const cases = ["manual", "on-tool-change", "60s", "5m", "1h"]
    for (const value of cases) {
      const { template, warnings } = parseTemplate(
        `---\ntemplate: true\nrefreshEvery: ${value}\n---\nbody\n`
      )
      expect(template?.frontmatter.refreshEvery).toBe(value)
      expect(warnings.filter(w => /refreshEvery/.test(w))).toEqual([])
    }
  })

  it("falls back to manual + warns on unknown refreshEvery", () => {
    const { template, warnings } = parseTemplate(
      `---\ntemplate: true\nrefreshEvery: whenever\n---\nbody\n`
    )
    expect(template?.frontmatter.refreshEvery).toBe("manual")
    expect(warnings.some(w => /unknown refreshEvery/.test(w))).toBe(true)
  })

  it("rewrites kind: integration → kind: tool with warning", () => {
    const raw = `---
template: true
dataSources:
  mrr: { kind: integration, ref: stripe.mrr }
---
body
`
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { template } = parseTemplate(raw)
    expect(template?.frontmatter.dataSources?.mrr).toMatchObject({
      kind: "tool",
      ref: "stripe.mrr",
    })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("rewrites kind: queryFiles (bare path) → kind: query with markdown glob", () => {
    const raw = `---
template: true
dataSources:
  tasks: { kind: queryFiles, path: /tasks }
---
body
`
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { template } = parseTemplate(raw)
    expect(template?.frontmatter.dataSources?.tasks).toMatchObject({
      kind: "query",
      include: "/tasks/**/*.md",
    })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe("refreshEveryToMs", () => {
  it("parses duration strings", () => {
    expect(refreshEveryToMs("60s")).toBe(60_000)
    expect(refreshEveryToMs("5m")).toBe(300_000)
    expect(refreshEveryToMs("2h")).toBe(7_200_000)
  })

  it("returns null for non-duration values", () => {
    expect(refreshEveryToMs("manual")).toBeNull()
    expect(refreshEveryToMs("on-tool-change")).toBeNull()
    expect(refreshEveryToMs("garbage")).toBeNull()
    expect(refreshEveryToMs(undefined)).toBeNull()
  })
})

// vi is globally available via vitest's `globals: true` — re-declare
// the import here for editors that don't flow globals.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import { vi } from "vitest"
