import { describe, expect, it } from "vitest"
import {
  parseByExtension,
  parseCsv,
  parseJson,
  parseMd,
  parseText,
  parseTsv,
  parseYaml,
  resolveWikilinks,
} from "./index.js"

describe("parseJson", () => {
  it("parses valid JSON", () => {
    expect(parseJson('{"a":1,"b":[2,3]}')).toEqual({ a: 1, b: [2, 3] })
  })

  it("empty input resolves to null", () => {
    expect(parseJson("   ")).toBeNull()
  })

  it("throws on malformed JSON (caller catches)", () => {
    expect(() => parseJson("{not json")).toThrow()
  })
})

describe("parseYaml", () => {
  it("parses valid YAML", () => {
    expect(parseYaml("a: 1\nb:\n  - 2\n  - 3")).toEqual({ a: 1, b: [2, 3] })
  })

  it("empty → null", () => {
    expect(parseYaml("")).toBeNull()
  })
})

describe("parseCsv", () => {
  it("parses header + rows", () => {
    const doc = parseCsv("a,b,c\n1,2,3\n4,5,6\n")
    expect(doc.columns).toEqual(["a", "b", "c"])
    expect(doc.rows).toEqual([
      { a: "1", b: "2", c: "3" },
      { a: "4", b: "5", c: "6" },
    ])
  })

  it("handles quoted fields with embedded delimiters and quotes", () => {
    const doc = parseCsv('a,b\n"hello, world","she said ""hi"""\n')
    expect(doc.rows).toEqual([{ a: "hello, world", b: 'she said "hi"' }])
  })

  it("handles CRLF line endings", () => {
    const doc = parseCsv("a,b\r\n1,2\r\n")
    expect(doc.rows).toEqual([{ a: "1", b: "2" }])
  })

  it("handles lone-CR (classic-Mac) line endings", () => {
    const doc = parseCsv("a,b\rc,d\re,f\r")
    expect(doc.columns).toEqual(["a", "b"])
    expect(doc.rows).toEqual([
      { a: "c", b: "d" },
      { a: "e", b: "f" },
    ])
  })

  it("handles BOM", () => {
    const doc = parseCsv("﻿a,b\n1,2\n")
    expect(doc.columns).toEqual(["a", "b"])
  })

  it("parseTsv uses tab delimiter", () => {
    const doc = parseTsv("a\tb\n1\t2\n")
    expect(doc.rows).toEqual([{ a: "1", b: "2" }])
  })

  it("missing fields become empty strings", () => {
    const doc = parseCsv("a,b,c\n1,2\n")
    expect(doc.rows).toEqual([{ a: "1", b: "2", c: "" }])
  })

  it("empty input → no columns, no rows", () => {
    expect(parseCsv("")).toEqual({ columns: [], rows: [] })
  })
})

describe("parseMd", () => {
  it("flattens frontmatter and exposes body under $body", () => {
    const raw = "---\ntitle: hi\nstatus: todo\n---\nHello world"
    const doc = parseMd(raw) as Record<string, unknown>
    expect(doc.title).toBe("hi")
    expect(doc.status).toBe("todo")
    expect(doc.$body).toBe("Hello world")
  })

  it("no-frontmatter markdown returns { $body: raw }", () => {
    const doc = parseMd("Just a body") as Record<string, unknown>
    expect(doc.$body).toBe("Just a body")
  })

  it("exposes rendered HTML under $html", () => {
    const raw = "---\ntitle: x\n---\n# Heading\n\n- a\n- b"
    const doc = parseMd(raw) as Record<string, unknown>
    expect(doc.$html).toContain("<h1")
    expect(doc.$html).toContain("Heading")
    expect(doc.$html).toContain("<li>a</li>")
  })

  it("never leaks raw [[wikilinks]] into rendered HTML", () => {
    const raw = "See [[incident-report]] and [[first-level-info-triage]]."
    const doc = parseMd(raw) as Record<string, unknown>
    const html = doc.$html as string
    expect(html).not.toContain("[[")
    expect(html).not.toContain("]]")
    // Dangling targets degrade to de-slugified plain text.
    expect(html).toContain("incident report")
    expect(html).toContain("first level info triage")
    // Raw markdown ($body) is left untouched by contract.
    expect(doc.$body).toContain("[[incident-report]]")
  })
})

describe("resolveWikilinks", () => {
  it("links a wikilink whose slug matches a heading in the same doc", () => {
    const md = "# Overview\n\nJump to [[overview]] for context."
    const out = resolveWikilinks(md)
    expect(out).toContain("[overview](#overview)")
    expect(out).not.toContain("[[")
  })

  it("de-links a target that has no matching anchor → plain text", () => {
    expect(resolveWikilinks("read [[commerce-overview]] later")).toBe(
      "read commerce overview later"
    )
  })

  it("honours an explicit [[slug|label]] label", () => {
    const md = "<a id=\"ch-fit\"></a>\n\n# Fit\n\nsee [[ch-fit|the fit chapter]]"
    const out = resolveWikilinks(md)
    expect(out).toContain("[the fit chapter](#ch-fit)")
  })

  it("resolves against injected extra slugs", () => {
    const out = resolveWikilinks("goto [[fashion-overview]]", {
      extraSlugs: ["fashion-overview"],
    })
    expect(out).toBe("goto [fashion overview](#fashion-overview)")
  })

  it("returns input unchanged when there are no wikilinks", () => {
    expect(resolveWikilinks("plain **markdown** only")).toBe(
      "plain **markdown** only"
    )
  })
})

describe("parseText", () => {
  it("wraps under $text", () => {
    expect(parseText("<html></html>")).toEqual({ $text: "<html></html>" })
  })
})

describe("parseByExtension", () => {
  it("routes by file extension", () => {
    expect(parseByExtension("foo.json", '{"a":1}')).toEqual({ a: 1 })
    expect(parseByExtension("foo.yaml", "a: 1")).toEqual({ a: 1 })
    expect(parseByExtension("foo.yml", "a: 1")).toEqual({ a: 1 })
    expect(parseByExtension("foo.csv", "a,b\n1,2\n")).toMatchObject({
      columns: ["a", "b"],
    })
    expect(parseByExtension("foo.tsv", "a\tb\n1\t2\n")).toMatchObject({
      columns: ["a", "b"],
    })
    const md = parseByExtension("foo.md", "---\nt: 1\n---\nhi") as Record<
      string,
      unknown
    >
    expect(md.t).toBe(1)
    expect(md.$body).toBe("hi")
    expect(parseByExtension("foo.txt", "plain")).toEqual({ $text: "plain" })
    expect(parseByExtension("foo.html", "<b/>")).toEqual({ $text: "<b/>" })
    expect(parseByExtension("foo.unknownext", "xyz")).toEqual({
      $text: "xyz",
    })
  })

  it("malformed content returns null", () => {
    expect(parseByExtension("foo.json", "{nope")).toBeNull()
  })
})
