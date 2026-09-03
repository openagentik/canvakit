/**
 * Parse a Commission-style markdown document into the structured `LegalInput`
 * parts/sections/paragraphs/tables format.
 *
 * Convention:
 *   # Title                → input.title
 *   **Case AT.41034 ...**  → input.caseReference (first bold-only line)
 *   **CONFIDENTIAL** ...   → input.confidentiality
 *   ## Part I -- ...       → part
 *   ### A. Section         → section within current part
 *   1. Paragraph text      → numbered paragraph
 *   | H1 | H2 |           → table (standard markdown)
 *   ## Annex A -- ...      → annex (## heading containing "Annex")
 */

import { z } from "zod"
import type { LegalInput } from "./legal-plugin.js"

interface Table {
  headers: string[]
  rows: Array<{ cells: string[] }>
}

interface Paragraph {
  number: number
  text: string
  emphasis?: boolean
}

interface Section {
  heading: string
  paragraphs: Paragraph[]
  tables?: Table[]
}

interface Part {
  title: string
  sections?: Section[]
  paragraphs?: Paragraph[]
  tables?: Table[]
}

interface Annex {
  title: string
  content: string
  tables?: Table[]
}

function stripBold(s: string): string {
  return s.replace(/\*\*(.+?)\*\*/g, "$1")
}

function parseTable(lines: string[]): Table {
  const headerLine = lines[0] ?? ""
  const dataLines = lines.slice(2)

  const parseCells = (line: string) =>
    line
      .split("|")
      .slice(1, -1)
      .map(c => c.trim())

  return {
    headers: parseCells(headerLine),
    rows: dataLines.map(l => ({ cells: parseCells(l) })),
  }
}

export function parseMarkdownToLegalInput(
  markdown: string
): Omit<
  LegalInput,
  "design" | "fonts" | "fontFamily" | "fontSize" | "lineHeight" | "pageMargin"
> {
  const lines = markdown.split("\n")

  let title = ""
  let caseReference = ""
  let confidentiality: string | undefined
  let date: string | undefined
  const parts: Part[] = []
  const annexes: Annex[] = []

  let currentPart: Part | null = null
  let currentSection: Section | null = null
  let currentAnnex: Annex | null = null
  let tableBuffer: string[] = []
  let annexContentBuffer: string[] = []

  function flushTable() {
    if (tableBuffer.length < 2) {
      tableBuffer = []
      return
    }
    const table = parseTable(tableBuffer)
    tableBuffer = []

    if (currentAnnex) {
      if (!currentAnnex.tables) currentAnnex.tables = []
      currentAnnex.tables.push(table)
    } else if (currentSection) {
      if (!currentSection.tables) currentSection.tables = []
      currentSection.tables.push(table)
    } else if (currentPart) {
      if (!currentPart.tables) currentPart.tables = []
      currentPart.tables.push(table)
    }
  }

  function flushSection() {
    if (currentSection && currentPart) {
      if (!currentPart.sections) currentPart.sections = []
      currentPart.sections.push(currentSection)
    }
    currentSection = null
  }

  function flushPart() {
    flushTable()
    flushSection()
    if (currentPart) parts.push(currentPart)
    currentPart = null
  }

  function flushAnnex() {
    flushTable()
    if (currentAnnex) {
      currentAnnex.content = annexContentBuffer.join("\n").trim()
      annexes.push(currentAnnex)
    }
    currentAnnex = null
    annexContentBuffer = []
  }

  function addParagraph(para: Paragraph) {
    if (currentSection) {
      currentSection.paragraphs.push(para)
    } else if (currentPart) {
      if (!currentPart.paragraphs) currentPart.paragraphs = []
      currentPart.paragraphs.push(para)
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    const trimmed = line.trim()

    // H1: title
    if (trimmed.startsWith("# ") && !trimmed.startsWith("## ")) {
      title = trimmed.slice(2).trim()
      continue
    }

    // H2: part or annex
    if (trimmed.startsWith("## ")) {
      flushTable()
      const heading = trimmed.slice(3).trim()

      if (/annex/i.test(heading)) {
        flushPart()
        flushAnnex()
        currentAnnex = { title: heading, content: "", tables: [] }
      } else {
        flushAnnex()
        flushPart()
        currentPart = { title: heading }
      }
      continue
    }

    // H3: section within current part
    if (trimmed.startsWith("### ")) {
      flushTable()
      flushSection()
      currentSection = {
        heading: trimmed.slice(4).trim(),
        paragraphs: [],
      }
      continue
    }

    // Horizontal rule
    if (trimmed === "---") continue

    // Empty line
    if (trimmed === "") continue

    // Table line
    if (trimmed.startsWith("|")) {
      tableBuffer.push(trimmed)
      continue
    } else if (tableBuffer.length > 0) {
      flushTable()
    }

    // Inside an annex: collect as content
    if (currentAnnex) {
      annexContentBuffer.push(trimmed)
      continue
    }

    // Numbered paragraph: "1. text" or "10. text"
    const paraMatch = trimmed.match(/^(\d+)\.\s+(.+)/)
    if (paraMatch) {
      const num = parseInt(paraMatch[1]!, 10)
      let text = paraMatch[2]!
      let emphasis = false

      if (text.startsWith("**") && text.endsWith("**")) {
        text = text.slice(2, -2)
        emphasis = true
      }
      text = stripBold(text)

      addParagraph({ number: num, text, emphasis: emphasis || undefined })
      continue
    }

    // Case reference: first bold-only line before any part
    if (!currentPart && !caseReference && /^\*\*.*\*\*$/.test(trimmed)) {
      const inner = trimmed.slice(2, -2)
      if (/case\s+at/i.test(inner) || /affaire/i.test(inner)) {
        caseReference = inner
        continue
      }
    }

    // Confidentiality marking
    if (!currentPart && !confidentiality && /confidential/i.test(trimmed)) {
      confidentiality = stripBold(trimmed)
      continue
    }

    // Date line (before parts, contains a year)
    if (!currentPart && !date && /\b20\d{2}\b/.test(trimmed)) {
      date = stripBold(trimmed)
      continue
    }
  }

  // Flush remaining
  flushTable()
  flushSection()
  if (currentPart) parts.push(currentPart)
  flushAnnex()

  return {
    title,
    caseReference,
    confidentiality,
    date,
    parts,
    annexes: annexes.length > 0 ? annexes : undefined,
  }
}
