import { describe, it, expect } from "vitest"
import { parseMarkdownToLegalInput } from "./markdown-parser.js"

const SAMPLE_MD = `# Observations of Agentik SAS on Meta's Pricing Announcements

**Case AT.41034 -- Exclusion of AI competitors from WhatsApp**

**CONFIDENTIAL** -- Contains business secrets.

---

## Part I -- Executive Summary

1. On 1 July 2026, Meta announced two measures.

2. **The present observations demonstrate the impact.**

3. The compliance implications are immediate.

---

## Part II -- Facts and Evidence

### A. The announcements of 1 July 2026

4. Meta's announcements comprise two distinct measures.

5. Meta Business Agent is a new category.

| Regime | Fee | Ratio |
|--------|-----|-------|
| Today | 0 | -- |
| 1 Oct 2026 | USD 0.0300 | 1.5-2.2x |

### B. The sequence of events

6. The pattern is consistent.

---

## Annex A -- Verified Rate References

All rates from Meta published cards.

| Market | Rate |
|--------|------|
| France | 0.0300 |
| Germany | 0.0550 |
`

describe("parseMarkdownToLegalInput", () => {
  const result = parseMarkdownToLegalInput(SAMPLE_MD)

  it("extracts the title", () => {
    expect(result.title).toBe(
      "Observations of Agentik SAS on Meta's Pricing Announcements"
    )
  })

  it("extracts the case reference", () => {
    expect(result.caseReference).toBe(
      "Case AT.41034 -- Exclusion of AI competitors from WhatsApp"
    )
  })

  it("extracts confidentiality", () => {
    expect(result.confidentiality).toContain("CONFIDENTIAL")
  })

  it("extracts two parts", () => {
    expect(result.parts).toHaveLength(2)
    expect(result.parts[0]!.title).toBe("Part I -- Executive Summary")
    expect(result.parts[1]!.title).toBe("Part II -- Facts and Evidence")
  })

  it("extracts numbered paragraphs in Part I", () => {
    expect(result.parts[0]!.paragraphs).toHaveLength(3)
    expect(result.parts[0]!.paragraphs![0]!.number).toBe(1)
    expect(result.parts[0]!.paragraphs![1]!.number).toBe(2)
    expect(result.parts[0]!.paragraphs![1]!.emphasis).toBe(true)
  })

  it("extracts sections within Part II", () => {
    expect(result.parts[1]!.sections).toHaveLength(2)
    expect(result.parts[1]!.sections![0]!.heading).toBe(
      "A. The announcements of 1 July 2026"
    )
  })

  it("extracts tables within sections", () => {
    const section = result.parts[1]!.sections![0]!
    expect(section.tables).toHaveLength(1)
    expect(section.tables![0]!.headers).toEqual(["Regime", "Fee", "Ratio"])
    expect(section.tables![0]!.rows).toHaveLength(2)
  })

  it("extracts annexes", () => {
    expect(result.annexes).toHaveLength(1)
    expect(result.annexes![0]!.title).toBe(
      "Annex A -- Verified Rate References"
    )
    expect(result.annexes![0]!.content).toContain("Meta published cards")
  })

  it("extracts tables within annexes", () => {
    expect(result.annexes![0]!.tables).toHaveLength(1)
    expect(result.annexes![0]!.tables![0]!.headers).toEqual(["Market", "Rate"])
  })
})
