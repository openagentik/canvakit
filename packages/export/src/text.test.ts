/**
 * htmlToText — the agent-facing `text` projection (HTML → LLM-readable
 * markdown). Asserts the content structure survives and the visual chrome is
 * stripped.
 */

import { describe, it, expect } from "vitest"

import { htmlToText, exportHtml } from "./index.js"

describe("htmlToText", () => {
  it("headings → #", () => {
    expect(htmlToText("<h1>Title</h1><h2>Sub</h2>")).toBe("# Title\n\n## Sub")
  })

  it("lists → - items", () => {
    const out = htmlToText("<ul><li>one</li><li>two</li></ul>")
    expect(out).toContain("- one")
    expect(out).toContain("- two")
  })

  it("links → [text](href)", () => {
    expect(htmlToText('<p>see <a href="https://x.com">here</a></p>')).toContain(
      "[here](https://x.com)"
    )
  })

  it("emphasis → ** / *", () => {
    expect(
      htmlToText("<p><strong>bold</strong> and <em>it</em></p>")
    ).toContain("**bold** and *it*")
  })

  it("strips <script> and <style> entirely", () => {
    const out = htmlToText(
      "<style>.x{color:red}</style><script>alert(1)</script><p>kept</p>"
    )
    expect(out).toBe("kept")
    expect(out).not.toContain("color")
    expect(out).not.toContain("alert")
  })

  it("reads <body> content, ignoring <head>", () => {
    const out = htmlToText(
      "<html><head><title>T</title><style>x</style></head><body><p>body text</p></body></html>"
    )
    expect(out).toBe("body text")
  })

  it("tables → markdown table", () => {
    const out = htmlToText(
      "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>"
    )
    expect(out).toContain("| A | B |")
    expect(out).toContain("| --- | --- |")
    expect(out).toContain("| 1 | 2 |")
  })

  it("<pre> → fenced code, contents preserved", () => {
    const out = htmlToText("<pre>const x = 1\nconst y = 2</pre>")
    expect(out).toContain("```")
    expect(out).toContain("const x = 1")
  })

  it("decodes entities", () => {
    expect(htmlToText("<p>a &amp; b &mdash; c &#39;d&#39;</p>")).toBe(
      "a & b — c 'd'"
    )
  })

  it("collapses runaway whitespace", () => {
    expect(htmlToText("<p>a</p>\n\n\n\n<p>b</p>")).toBe("a\n\nb")
  })
})

describe("exportHtml — text format", () => {
  it("produces a .txt markdown artifact", async () => {
    const a = await exportHtml("<h1>Brief</h1><p>hello</p>", {
      format: "text",
      name: "brief",
    })
    expect(a.format).toBe("text")
    expect(a.filename).toBe("brief.txt")
    expect(a.mime).toMatch(/markdown/)
    expect(a.bytes.toString("utf8")).toBe("# Brief\n\nhello")
  })
})
