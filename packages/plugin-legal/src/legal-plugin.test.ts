import { describe, it, expect } from "vitest"
import {
  legalInputSchema,
  legalPlugin,
  type LegalInput,
} from "./legal-plugin.js"
import { PluginSourceRegistry } from "@canvakit/agent"

const MINIMAL_INPUT: LegalInput = {
  title: "Observations of Agentik SAS",
  caseReference: "Case AT.41034",
  confidentiality: "CONFIDENTIAL",
  parts: [
    {
      title: "Part I -- Executive Summary",
      paragraphs: [
        { number: 1, text: "On 1 July 2026, Meta announced two measures." },
        {
          number: 2,
          text: "The present observations demonstrate the impact.",
          emphasis: true,
        },
      ],
    },
  ],
}

describe("legalInputSchema", () => {
  it("parses minimal valid input", () => {
    const result = legalInputSchema.parse(MINIMAL_INPUT)
    expect(result.title).toBe("Observations of Agentik SAS")
    expect(result.parts).toHaveLength(1)
    expect(result.parts[0]!.paragraphs).toHaveLength(2)
  })

  it("rejects empty title", () => {
    expect(() =>
      legalInputSchema.parse({ ...MINIMAL_INPUT, title: "" })
    ).toThrow()
  })

  it("rejects empty caseReference", () => {
    expect(() =>
      legalInputSchema.parse({ ...MINIMAL_INPUT, caseReference: "" })
    ).toThrow()
  })

  it("accepts input with tables", () => {
    const withTables: LegalInput = {
      ...MINIMAL_INPUT,
      parts: [
        {
          ...MINIMAL_INPUT.parts[0]!,
          tables: [
            {
              headers: ["Regime", "Fee", "Ratio"],
              rows: [
                { cells: ["Today", "0", "--"] },
                { cells: ["1 Oct 2026", "USD 0.0300", "1.5-2.2x"] },
              ],
            },
          ],
        },
      ],
    }
    const result = legalInputSchema.parse(withTables)
    expect(result.parts[0]!.tables).toHaveLength(1)
  })

  it("accepts input with annexes", () => {
    const withAnnexes: LegalInput = {
      ...MINIMAL_INPUT,
      annexes: [
        {
          title: "Annex A -- Rate References",
          content: "All rates from Meta published cards.",
          tables: [
            {
              headers: ["Market", "Rate"],
              rows: [{ cells: ["France", "0.0300"] }],
            },
          ],
        },
      ],
    }
    const result = legalInputSchema.parse(withAnnexes)
    expect(result.annexes).toHaveLength(1)
  })

  it("accepts presentation overrides", () => {
    const result = legalInputSchema.parse({
      ...MINIMAL_INPUT,
      fontFamily: "Georgia, serif",
      fontSize: "12pt",
      lineHeight: "1.6",
      pageMargin: "3cm",
    })
    expect(result.fontFamily).toBe("Georgia, serif")
  })
})

describe("legalPlugin", () => {
  it("has type 'legal'", () => {
    expect(legalPlugin.type).toBe("legal")
  })

  it("outputs pdf", () => {
    expect(legalPlugin.output).toBe("pdf")
  })

  it("registers into a PluginSourceRegistry", async () => {
    const registry = new PluginSourceRegistry()
    registry.registerPlugin(legalPlugin)
    const resolved = await registry.resolve("legal")
    expect(resolved).not.toBeNull()
  })

  it("does not resolve unknown type", async () => {
    const registry = new PluginSourceRegistry()
    registry.registerPlugin(legalPlugin)
    expect(await registry.resolve("unknown")).toBeNull()
  })
})

describe("refine boundary", () => {
  it("allows editing fontFamily", () => {
    const edited = legalPlugin.refine!.apply(MINIMAL_INPUT, {
      path: "fontFamily",
      value: "Georgia, serif",
    })
    expect(edited.fontFamily).toBe("Georgia, serif")
  })

  it("allows editing fontSize", () => {
    const edited = legalPlugin.refine!.apply(MINIMAL_INPUT, {
      path: "fontSize",
      value: "12pt",
    })
    expect(edited.fontSize).toBe("12pt")
  })

  it("allows editing design", () => {
    const edited = legalPlugin.refine!.apply(MINIMAL_INPUT, {
      path: "design",
      value: "dk:heritage",
    })
    expect(edited.design).toBe("dk:heritage")
  })

  it("rejects editing title", () => {
    expect(() =>
      legalPlugin.refine!.apply(MINIMAL_INPUT, {
        path: "title",
        value: "Changed title",
      })
    ).toThrow(/outside editableScope/)
  })

  it("rejects editing parts", () => {
    expect(() =>
      legalPlugin.refine!.apply(MINIMAL_INPUT, {
        path: "parts",
        value: [],
      })
    ).toThrow(/outside editableScope/)
  })

  it("rejects editing caseReference", () => {
    expect(() =>
      legalPlugin.refine!.apply(MINIMAL_INPUT, {
        path: "caseReference",
        value: "AT.99999",
      })
    ).toThrow(/outside editableScope/)
  })
})
