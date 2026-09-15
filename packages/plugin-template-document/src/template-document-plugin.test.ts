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
