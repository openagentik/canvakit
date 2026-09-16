import { describe, it, expect } from "vitest"
import { PluginSourceRegistry, defaultRegistry } from "@canvakit/agent"
import {
  templateDocumentPlugin,
  buildHtml,
} from "./template-document-plugin.js"
import type { TemplateDocumentInput } from "./field-schema.js"
import { register } from "./index.js"

const MINIMAL_INPUT: TemplateDocumentInput = {
  title: "Sample Fillable Form",
  sections: [
    {
      heading: "Cover",
      fields: [{ type: "blank", label: "Candidate Name", lines: 1 }],
    },
  ],
}

describe("templateDocumentPlugin", () => {
  it("has type 'template_document'", () => {
    expect(templateDocumentPlugin.type).toBe("template_document")
  })

  it("outputs pdf", () => {
    expect(templateDocumentPlugin.output).toBe("pdf")
  })

  it("registers into a PluginSourceRegistry", async () => {
    const registry = new PluginSourceRegistry()
    registry.registerPlugin(templateDocumentPlugin)
    expect(await registry.resolve("template_document")).not.toBeNull()
  })

  it("does not resolve unknown type", async () => {
    const registry = new PluginSourceRegistry()
    registry.registerPlugin(templateDocumentPlugin)
    expect(await registry.resolve("unknown")).toBeNull()
  })
})

describe("register()", () => {
  it("makes 'template_document' resolvable on the default registry", async () => {
    register()
    expect(await defaultRegistry.resolve("template_document")).not.toBeNull()
  })
})

describe("buildHtml — image_placeholder", () => {
  const documentWith = (src?: string): TemplateDocumentInput => ({
    title: "Sample Fillable Form",
    sections: [
      {
        heading: "Cover",
        fields: [
          {
            type: "image_placeholder",
            id: "stage5-photo",
            label: "Attach photo evidence",
            captionLabel: "Caption",
            ...(src ? { src } : {}),
          },
        ],
      },
    ],
  })

  it("renders the unchanged placeholder box when src is absent", () => {
    const html = buildHtml(documentWith())
    expect(html).toContain(
      `<div class="image-box"><span class="image-box-label">Attach photo evidence</span></div>`
    )
    expect(html).not.toContain("<img")
    expect(html).not.toContain('class="image-box has-image"')
    // Explicitly-undefined src behaves identically to an omitted one.
    expect(buildHtml(documentWith(undefined))).toBe(html)
  })

  it("renders a real <img src=...> when src is present, box classed has-image", () => {
    const html = buildHtml(documentWith("https://example.com/photo.png"))
    expect(html).toContain(
      `<div class="image-box has-image"><img src="https://example.com/photo.png" alt="Attach photo evidence"></div>`
    )
    expect(html).not.toContain('<span class="image-box-label">')
  })
})

describe("refine boundary", () => {
  const { refine } = templateDocumentPlugin
  if (!refine) throw new Error("template_document plugin must be refinable")

  it("allows editing pageMargin only, leaving the rest untouched", () => {
    const edited = refine.apply(MINIMAL_INPUT, {
      path: "pageMargin",
      value: "3cm",
    })
    expect(edited.pageMargin).toBe("3cm")
    expect(edited.title).toBe(MINIMAL_INPUT.title)
    expect(edited.sections).toBe(MINIMAL_INPUT.sections)
  })

  it("does not mutate the original input", () => {
    refine.apply(MINIMAL_INPUT, { path: "pageMargin", value: "3cm" })
    expect(MINIMAL_INPUT.pageMargin).toBeUndefined()
  })

  it("allows editing design, fontFamily, fontSize", () => {
    expect(
      refine.apply(MINIMAL_INPUT, { path: "design", value: "dk:heritage" })
        .design
    ).toBe("dk:heritage")
    expect(
      refine.apply(MINIMAL_INPUT, { path: "fontFamily", value: "Georgia" })
        .fontFamily
    ).toBe("Georgia")
    expect(
      refine.apply(MINIMAL_INPUT, { path: "fontSize", value: "11pt" }).fontSize
    ).toBe("11pt")
  })

  it("rejects editing title", () => {
    expect(() =>
      refine.apply(MINIMAL_INPUT, { path: "title", value: "Changed" })
    ).toThrow(/outside editableScope/)
  })

  it("rejects editing sections", () => {
    expect(() =>
      refine.apply(MINIMAL_INPUT, { path: "sections", value: [] })
    ).toThrow(/outside editableScope/)
  })

  it("rejects a type-mismatched value for an in-scope field", () => {
    expect(() =>
      refine.apply(MINIMAL_INPUT, { path: "pageMargin", value: 123 })
    ).toThrow()
  })
})

describe("buildHtml — filled values", () => {
  const documentWith = (
    field:
      | Extract<import("./field-schema.js").Field, { type: "blank" }>
      | Extract<import("./field-schema.js").Field, { type: "checkbox_group" }>
      | Extract<import("./field-schema.js").Field, { type: "table" }>
  ): TemplateDocumentInput => ({
    title: "Sample Fillable Form",
    sections: [{ heading: "Cover", fields: [field] }],
  })

  it("renders a filled blank on its ruled line, padded to the template's lines", () => {
    const html = buildHtml(
      documentWith({
        type: "blank",
        label: "Subject",
        lines: 3,
        value: "Heritage Studies",
      })
    )
    expect(html).toContain(
      `<div class="blank-line filled">Heritage Studies</div>`
    )
    // Two remaining rules stay empty for hand completion.
    expect(html.match(/<div class="blank-line"><\/div>/g)).toHaveLength(2)
  })

  it("escapes HTML in a filled blank value", () => {
    const html = buildHtml(
      documentWith({
        type: "blank",
        label: "Subject",
        lines: 1,
        value: "<script>",
      })
    )
    expect(html).toContain("&lt;script&gt;")
    expect(html).not.toContain("<script>")
  })

  it("splits a multi-line value across rules", () => {
    const html = buildHtml(
      documentWith({
        type: "blank",
        label: "Summary",
        lines: 1,
        value: "line one\nline two",
      })
    )
    expect(html).toContain(`<div class="blank-line filled">line one</div>`)
    expect(html).toContain(`<div class="blank-line filled">line two</div>`)
  })

  it("ticks only the checked checkbox options", () => {
    const html = buildHtml(
      documentWith({
        type: "checkbox_group",
        label: "Methods",
        options: ["Observation", "Interviews"],
        allowOther: false,
        checked: ["Interviews"],
      })
    )
    expect(html).toContain(`checkbox-box"></span>Observation`)
    expect(html).toContain(`checkbox-box checked"></span>Interviews`)
  })

  it("renders an undeclared checked entry as a filled Other line", () => {
    const html = buildHtml(
      documentWith({
        type: "checkbox_group",
        label: "Methods",
        options: ["Observation"],
        allowOther: false,
        checked: ["Focus groups"],
      })
    )
    expect(html).toContain(`checkbox-box checked"></span>Other: Focus groups`)
  })

  it("fills table cells row-for-row and keeps empty rows below", () => {
    const html = buildHtml(
      documentWith({
        type: "table",
        label: "Observations",
        headers: ["Date", "Finding"],
        rows: 3,
        values: [["12 Mar", "Old bridge cracked"]],
      })
    )
    expect(html).toContain(
      `<tr><td>12 Mar</td><td>Old bridge cracked</td></tr>`
    )
    // Two template rows remain empty.
    expect(
      html.match(/<tr><td>&nbsp;<\/td><td>&nbsp;<\/td><\/tr>/g)
    ).toHaveLength(2)
  })

  it("grows the table past the template's rows when values need more", () => {
    const html = buildHtml(
      documentWith({
        type: "table",
        label: "References",
        headers: ["Source"],
        rows: 1,
        values: [["a"], ["b"], ["c"]],
      })
    )
    expect(html.match(/<tr>/g)).toHaveLength(4) // header + 3 filled rows
  })

  it("leaves a valueless document byte-identical to the blank render", () => {
    const blankForm = buildHtml(
      documentWith({ type: "blank", label: "Subject", lines: 2 })
    )
    const withUndefined = buildHtml(
      documentWith({
        type: "blank",
        label: "Subject",
        lines: 2,
        value: undefined,
      })
    )
    expect(withUndefined).toBe(blankForm)
  })
})

describe("buildHtml — image_placeholder caption/description values", () => {
  it("pre-fills the caption and description ruled lines when present", () => {
    const html = buildHtml({
      title: "Sample Fillable Form",
      sections: [
        {
          heading: "Cover",
          fields: [
            {
              type: "image_placeholder",
              id: "stage5-photo",
              label: "Attach photo evidence",
              captionLabel: "Caption",
              descriptionLabel: "Description",
              caption: "Fig 1 — poster",
              description: "Printed poster photographed at the workshop.",
            },
          ],
        },
      ],
    })
    expect(html).toContain(
      `<div class="blank-line filled">Fig 1 — poster</div>`
    )
    expect(html).toContain(
      `<div class="blank-line filled">Printed poster photographed at the workshop.</div>`
    )
  })
})
