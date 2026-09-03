#!/usr/bin/env tsx
/**
 * One-shot script: render the AT.41034 Observations via plugin-legal.
 * Reads the markdown, parses it, generates the PDF.
 */

import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseMarkdownToLegalInput } from "./src/markdown-parser.js"
import { legalPlugin } from "./src/legal-plugin.js"

const STUDIO_ROOT = "/Volumes/SSDExternalMacStudio/Code/products/agentik/agentik-studio"
const MD_PATH = resolve(STUDIO_ROOT, ".local/at41034/AT41034_Observations_1July_REWRITE.md")
const OUT_PATH = resolve(STUDIO_ROOT, ".local/at41034/AT41034_Observations_CANVAKIT.pdf")

const markdown = readFileSync(MD_PATH, "utf-8")
const content = parseMarkdownToLegalInput(markdown)

const input = {
  ...content,
  fontFamily: "'Times New Roman', Times, serif",
  fontSize: "11.5pt",
  lineHeight: "1.5",
  pageMargin: "2.5cm 2.5cm 3cm 2.5cm",
}

console.log(`Parsed: ${content.parts.length} parts, ${content.annexes?.length ?? 0} annexes`)
console.log(`Title: ${content.title}`)
console.log(`Case: ${content.caseReference}`)

const result = await legalPlugin.render(input, { cwd: process.cwd() })
writeFileSync(OUT_PATH, result.bytes)
console.log(`PDF written: ${OUT_PATH} (${result.bytes.length} bytes)`)
