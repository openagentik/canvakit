import { describe, it, expect } from "vitest"
import {
  templateDocumentInputSchema,
  type TemplateDocumentInput,
} from "./field-schema.js"

const VALID_DOCUMENT: TemplateDocumentInput = {
  title: "Sample Fillable Form",
  subtitle: "A schema smoke test",
  sections: [
    {
      heading: "Cover",
      fields: [{ type: "blank", label: "Candidate Name", lines: 1 }],
    },
    {
      heading: "Investigation",
      purpose: "Capture the research phase.",
      fields: [
        {
          type: "checkbox_group",
          label: "Methods used",
          options: ["Observation", "Interviews"],
          allowOther: true,
        },
        {
          type: "table",
          label: "Observations",
          headers: ["Date", "Finding"],
          rows: 4,
        },
        { type: "hint", text: "Cite at least two sources." },
        {
          type: "image_placeholder",
          label: "Attach photo evidence",
          captionLabel: "Caption",
          descriptionLabel: "Description",
        },
      ],
    },
  ],
}

describe("templateDocumentInputSchema", () => {
  it("parses a valid full document", () => {
    const result = templateDocumentInputSchema.parse(VALID_DOCUMENT)
    expect(result.sections).toHaveLength(2)
    const [, investigation] = result.sections
    if (!investigation) throw new Error("expected a second section")
    expect(investigation.fields).toHaveLength(4)
  })

  it("rejects a field missing the type discriminant", () => {
    const invalid = {
      ...VALID_DOCUMENT,
      sections: [
        {
          heading: "Broken",
          fields: [{ label: "No type here" }],
        },
      ],
    }
    expect(() => templateDocumentInputSchema.parse(invalid)).toThrow()
  })

  it("rejects a checkbox_group with empty options", () => {
    const invalid = {
      ...VALID_DOCUMENT,
      sections: [
        {
          heading: "Broken",
          fields: [
            {
              type: "checkbox_group",
              label: "Empty",
              options: [],
              allowOther: false,
            },
          ],
        },
      ],
    }
    expect(() => templateDocumentInputSchema.parse(invalid)).toThrow()
  })

  it("rejects a document with no sections", () => {
    expect(() =>
      templateDocumentInputSchema.parse({ ...VALID_DOCUMENT, sections: [] })
    ).toThrow()
  })

  it("parses the existing fixture (no id/src) unchanged — backward compatible", () => {
    const result = templateDocumentInputSchema.parse(VALID_DOCUMENT)
    for (const section of result.sections) {
      for (const field of section.fields) {
        expect(field.id).toBeUndefined()
        if (field.type === "image_placeholder") {
          expect(field.src).toBeUndefined()
        }
      }
    }
  })

  it("accepts an optional id on every field type", () => {
    const result = templateDocumentInputSchema.parse({
      title: "T",
      sections: [
        {
          heading: "H",
          fields: [
            { type: "blank", id: "f-blank", label: "L" },
            {
              type: "checkbox_group",
              id: "f-checkbox",
              label: "L2",
              options: ["a"],
            },
            {
              type: "table",
              id: "f-table",
              headers: ["A"],
              rows: 1,
            },
            { type: "hint", id: "f-hint", text: "Hint text" },
            {
              type: "image_placeholder",
              id: "f-image",
              label: "Photo",
            },
          ],
        },
      ],
    })
    const [section] = result.sections
    if (!section) throw new Error("expected a section")
    expect(section.fields.map(f => f.id)).toEqual([
      "f-blank",
      "f-checkbox",
      "f-table",
      "f-hint",
      "f-image",
    ])
  })

  it("accepts an optional src url on image_placeholder", () => {
    const result = templateDocumentInputSchema.parse({
      title: "T",
      sections: [
        {
          heading: "H",
          fields: [
            {
              type: "image_placeholder",
              label: "Photo",
              src: "https://example.com/photo.png",
            },
          ],
        },
      ],
    })
    const [section] = result.sections
    if (!section) throw new Error("expected a section")
    const [field] = section.fields
    if (!field || field.type !== "image_placeholder") {
      throw new Error("expected an image_placeholder field")
    }
    expect(field.src).toBe("https://example.com/photo.png")
  })

  it("rejects a non-url src on image_placeholder", () => {
    expect(() =>
      templateDocumentInputSchema.parse({
        title: "T",
        sections: [
          {
            heading: "H",
            fields: [
              {
                type: "image_placeholder",
                label: "Photo",
                src: "not-a-url",
              },
            ],
          },
        ],
      })
    ).toThrow()
  })

  it("defaults blank lines to 1 and allowOther to false", () => {
    const result = templateDocumentInputSchema.parse({
      title: "T",
      sections: [
        {
          heading: "H",
          fields: [
            { type: "blank", label: "L" },
            {
              type: "checkbox_group",
              label: "L2",
              options: ["a"],
            },
          ],
        },
      ],
    })
    const [section] = result.sections
    if (!section) throw new Error("expected a section")
    const [blank, group] = section.fields
    if (!blank || !group) throw new Error("expected two fields")
    if (blank.type !== "blank" || group.type !== "checkbox_group") {
      throw new Error("unexpected field type")
    }
    expect(blank.lines).toBe(1)
    expect(group.allowOther).toBe(false)
  })
})
