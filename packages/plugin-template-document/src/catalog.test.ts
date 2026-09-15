import { describe, it, expect } from "vitest"
import {
  registerAppTemplateDocuments,
  getTemplateDocumentsForApp,
  getTemplateDocumentForApp,
  getRegisteredTemplateDocumentApps,
  type TemplateDocumentCatalogEntry,
} from "./catalog.js"

const ENTRY: TemplateDocumentCatalogEntry = {
  id: "sample-form",
  title: "Sample Form",
  document: {
    title: "Sample Form",
    sections: [
      {
        heading: "Cover",
        fields: [{ type: "blank", label: "Name", lines: 1 }],
      },
    ],
  },
}

describe("template document catalog", () => {
  it("round-trips registerAppTemplateDocuments / getTemplateDocumentForApp / getTemplateDocumentsForApp", () => {
    registerAppTemplateDocuments("catalog-test-app", {
      entries: { "sample-form": ENTRY },
    })

    expect(getTemplateDocumentsForApp("catalog-test-app")).toEqual({
      "sample-form": ENTRY,
    })
    expect(
      getTemplateDocumentForApp("sample-form", "catalog-test-app")
    ).toEqual(ENTRY)
    expect(getRegisteredTemplateDocumentApps()).toContain("catalog-test-app")
  })

  it("is case-insensitive on the app name", () => {
    registerAppTemplateDocuments("Catalog-Test-App-2", {
      entries: { "sample-form": ENTRY },
    })
    expect(
      getTemplateDocumentForApp("sample-form", "catalog-test-app-2")
    ).toEqual(ENTRY)
  })

  it("returns {} / undefined for an unregistered app", () => {
    expect(getTemplateDocumentsForApp("never-registered-app")).toEqual({})
    expect(
      getTemplateDocumentForApp("sample-form", "never-registered-app")
    ).toBeUndefined()
  })

  it("returns undefined for an unknown id within a registered app", () => {
    registerAppTemplateDocuments("catalog-test-app-3", {
      entries: { "sample-form": ENTRY },
    })
    expect(
      getTemplateDocumentForApp("does-not-exist", "catalog-test-app-3")
    ).toBeUndefined()
  })
})
