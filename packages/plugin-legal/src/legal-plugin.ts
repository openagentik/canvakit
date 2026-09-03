/**
 * The `legal` output-type plugin — a DECLARATIVE canvakit plugin for formal
 * legal submissions (EU Commission style, numbered paragraphs, tables, annexes).
 *
 * Separates CONTENT (structured document data: parts, paragraphs, tables) from
 * PRESENTATION (fonts, page margins, header style, confidentiality marking).
 * The refine boundary enforces this: `apply` may touch presentation, never content.
 *
 * Renders to a paginated A4 PDF with `page-break-inside: avoid` on tables and
 * `page-break-after: avoid` on headings — the two layout invariants for legal docs.
 */

import { z } from "zod"
import type {
  Artifact,
  CanvakitPlugin,
  Edit,
  PluginContext,
  RefineCapability,
} from "@canvakit/agent"
import {
  exportCanvas,
  type ExportCanvasInput,
  type ExportOptions,
} from "@canvakit/export"
import {
  designkitExtension,
  type FetchFontFaces,
  type FontMode,
} from "@canvakit/designkit"
import { createNodeFs } from "./node-fs.js"

export const FETCH_FONT_FACES_EXTRA_KEY = "legal.fetchFontFaces"

function isFetchFontFaces(value: unknown): value is FetchFontFaces {
  return typeof value === "function"
}

function extractFontFetcher(ctx: PluginContext): FetchFontFaces | undefined {
  const raw = ctx.extra?.[FETCH_FONT_FACES_EXTRA_KEY]
  return isFetchFontFaces(raw) ? raw : undefined
}

const tableRowSchema = z.object({
  cells: z.array(z.string()),
})

const tableSchema = z.object({
  headers: z.array(z.string()),
  rows: z.array(tableRowSchema),
})

const paragraphSchema = z.object({
  number: z.number().int().positive(),
  text: z.string(),
  emphasis: z.boolean().optional(),
})

const sectionSchema = z.object({
  heading: z.string(),
  paragraphs: z.array(paragraphSchema),
  tables: z.array(tableSchema).optional(),
})

const partSchema = z.object({
  title: z.string(),
  sections: z.array(sectionSchema).optional(),
  paragraphs: z.array(paragraphSchema).optional(),
  tables: z.array(tableSchema).optional(),
})

const annexSchema = z.object({
  title: z.string(),
  content: z.string(),
  tables: z.array(tableSchema).optional(),
})

export const legalInputSchema = z.object({
  /** Structured content (provide these OR contentPath, not both). */
  title: z.string().min(1),
  caseReference: z.string().min(1),
  confidentiality: z.string().optional(),
  date: z.string().optional(),
  parts: z.array(partSchema),
  annexes: z.array(annexSchema).optional(),

  /** Presentation — safe for refine edits. */
  design: z.string().min(1).optional(),
  fonts: z.enum(["link", "embed", "none"]).optional(),
  fontFamily: z.string().optional(),
  fontSize: z.string().optional(),
  lineHeight: z.string().optional(),
  pageMargin: z.string().optional(),
})

/**
 * Markdown-first input: point to a .md file, the parser extracts structured
 * content automatically. Presentation fields work identically.
 */
export const legalMarkdownInputSchema = z.object({
  contentPath: z.string().min(1),

  design: z.string().min(1).optional(),
  fonts: z.enum(["link", "embed", "none"]).optional(),
  fontFamily: z.string().optional(),
  fontSize: z.string().optional(),
  lineHeight: z.string().optional(),
  pageMargin: z.string().optional(),
})

export type LegalMarkdownInput = z.infer<typeof legalMarkdownInputSchema>

export type LegalInput = z.infer<typeof legalInputSchema>

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function renderTable(table: z.infer<typeof tableSchema>): string {
  const ths = table.headers.map(h => `<th>${escapeHtml(h)}</th>`).join("")
  const rows = table.rows
    .map(
      r => `<tr>${r.cells.map(c => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`
    )
    .join("\n")
  return `<table><thead><tr>${ths}</tr></thead><tbody>${rows}</tbody></table>`
}

function renderParagraph(p: z.infer<typeof paragraphSchema>): string {
  const text = p.emphasis
    ? `<strong>${escapeHtml(p.text)}</strong>`
    : escapeHtml(p.text)
  return `<p><span class="para-num">${p.number}.</span> ${text}</p>`
}

function renderSection(section: z.infer<typeof sectionSchema>): string {
  const parts: string[] = [`<h3>${escapeHtml(section.heading)}</h3>`]
  for (const p of section.paragraphs) parts.push(renderParagraph(p))
  if (section.tables) {
    for (const t of section.tables) parts.push(renderTable(t))
  }
  return parts.join("\n")
}

function renderPart(part: z.infer<typeof partSchema>): string {
  const parts: string[] = [`<h2>${escapeHtml(part.title)}</h2>`]
  if (part.paragraphs) {
    for (const p of part.paragraphs) parts.push(renderParagraph(p))
  }
  if (part.tables) {
    for (const t of part.tables) parts.push(renderTable(t))
  }
  if (part.sections) {
    for (const s of part.sections) parts.push(renderSection(s))
  }
  return parts.join("\n")
}

function renderAnnex(annex: z.infer<typeof annexSchema>): string {
  const parts: string[] = [
    `<h2>${escapeHtml(annex.title)}</h2>`,
    `<p>${escapeHtml(annex.content)}</p>`,
  ]
  if (annex.tables) {
    for (const t of annex.tables) parts.push(renderTable(t))
  }
  return parts.join("\n")
}

export function buildHtml(input: LegalInput): string {
  const fontFamily = input.fontFamily ?? "'Times New Roman', Times, serif"
  const fontSize = input.fontSize ?? "11.5pt"
  const lineHeight = input.lineHeight ?? "1.5"
  const pageMargin = input.pageMargin ?? "2.5cm 3cm 3cm 3cm"
  const confidentialLabel = input.confidentiality ?? ""
  const caseRef = escapeHtml(input.caseReference)

  const cover: string[] = []
  cover.push(`<section class="cover">`)
  cover.push(`<div class="cover-inner">`)
  if (confidentialLabel) {
    cover.push(`<p class="cover-marking">${escapeHtml(confidentialLabel)}</p>`)
  }
  cover.push(`<h1 class="cover-title">${escapeHtml(input.title)}</h1>`)
  cover.push(`<p class="cover-case">${caseRef}</p>`)
  if (input.date) {
    cover.push(`<p class="cover-date">${escapeHtml(input.date)}</p>`)
  }
  cover.push(`</div>`)
  cover.push(`</section>`)

  const body: string[] = []
  for (const part of input.parts) body.push(renderPart(part))

  if (input.annexes && input.annexes.length > 0) {
    body.push(`<hr class="annex-rule">`)
    for (const annex of input.annexes) body.push(renderAnnex(annex))
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
/* ── Page geometry & running headers/footers (CSS Paged Media) ── */
@page {
  size: A4;
  margin: ${pageMargin};

  @top-left {
    content: "${caseRef}";
    font-family: ${fontFamily};
    font-size: 8pt;
    color: #888;
  }
  @top-right {
    content: "${confidentialLabel ? escapeHtml(confidentialLabel).split(" ")[0] : ""}";
    font-family: ${fontFamily};
    font-size: 8pt;
    font-weight: bold;
    color: #c00;
  }
  @bottom-center {
    content: counter(page) " / " counter(pages);
    font-family: ${fontFamily};
    font-size: 8.5pt;
    color: #666;
  }
  @bottom-right {
    content: "Agentik SAS";
    font-family: ${fontFamily};
    font-size: 8pt;
    color: #aaa;
  }
}

/* Cover page: no header/footer, centered content */
@page cover {
  margin: 0;
  @top-left { content: none; }
  @top-right { content: none; }
  @bottom-center { content: none; }
  @bottom-right { content: none; }
}

/* ── Base typography ── */
body {
  font-family: ${fontFamily};
  font-size: ${fontSize};
  line-height: ${lineHeight};
  color: #1a1a1a;
  max-width: 100%;
  margin: 0;
  padding: 0;
}

/* ── Cover page ── */
.cover {
  page: cover;
  page-break-after: always;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  background: #fafafa;
  border-bottom: 4px solid #333;
}
.cover-inner {
  text-align: center;
  max-width: 80%;
  padding: 4cm 2cm;
}
.cover-title {
  font-size: 20pt;
  font-weight: bold;
  margin-bottom: 1em;
  line-height: 1.3;
  color: #111;
}
.cover-case {
  font-size: 12pt;
  color: #444;
  margin-bottom: 0.5em;
  font-style: italic;
}
.cover-date {
  font-size: 11pt;
  color: #666;
  margin-top: 2em;
}
.cover-marking {
  font-size: 13pt;
  font-weight: bold;
  color: #c00;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  margin-bottom: 3em;
  padding: 0.3em 1em;
  border: 2px solid #c00;
  display: inline-block;
}

/* ── Document body ── */
h2 {
  font-size: 13pt;
  margin-top: 2em;
  margin-bottom: 0.5em;
  padding-bottom: 4px;
  border-bottom: 1.5px solid #333;
  page-break-after: avoid;
  color: #111;
}
h3 {
  font-size: 12pt;
  margin-top: 1.5em;
  margin-bottom: 0.3em;
  font-style: italic;
  page-break-after: avoid;
  color: #222;
}
p {
  text-align: justify;
  margin: 0.5em 0;
  orphans: 3;
  widows: 3;
}
.para-num {
  font-weight: bold;
  margin-right: 0.3em;
  color: #333;
}

/* ── Tables ── */
table {
  width: 100%;
  border-collapse: collapse;
  margin: 1em 0;
  font-size: 10pt;
  page-break-inside: avoid;
}
thead { display: table-header-group; }
th {
  border: 1px solid #555;
  padding: 6px 8px;
  text-align: left;
  background: #eee;
  font-weight: bold;
  font-size: 9.5pt;
  color: #222;
}
td {
  border: 1px solid #999;
  padding: 5px 8px;
  text-align: left;
}
tr:nth-child(even) td { background: #fafafa; }

/* ── Separators ── */
hr {
  border: none;
  border-top: 1px solid #bbb;
  margin: 2em 0;
}
.annex-rule {
  border-top: 2px solid #333;
  margin: 3em 0 2em;
}
</style>
</head>
<body>
${cover.join("\n")}
${body.join("\n")}
</body>
</html>`
}

async function buildExportInput(
  input: LegalInput,
  ctx: PluginContext
): Promise<ExportCanvasInput> {
  const cwd = ctx.cwd ?? process.cwd()
  const filesystem = createNodeFs(cwd)
  const html = buildHtml(input)

  const fetchFontFaces = extractFontFetcher(ctx)
  const extensions = [
    designkitExtension({
      fonts: (input.fonts ?? "embed") as FontMode,
      ...(input.design ? { overrideDesign: input.design } : {}),
      ...(fetchFontFaces ? { fetchFontFaces } : {}),
    }),
  ]

  return {
    template: html,
    templatePath: "legal-submission.html",
    filesystem,
    variables: {},
    extensions,
  }
}

const PLAIN: Pick<ExportOptions, "medium"> = { medium: "web" }

function outputFilename(input: LegalInput): string {
  const slug = input.caseReference
    .replace(/[^a-zA-Z0-9.-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
  return `${slug}_Observations.pdf`
}

const refine: RefineCapability<LegalInput> = {
  rubric: [
    {
      id: "no-table-break",
      criterion:
        "No table is split across a page boundary — every table starts and ends on the same page.",
      weight: 3,
    },
    {
      id: "heading-attached",
      criterion:
        "Every heading (Part, Section) has at least two paragraphs or one table below it on the same page — no orphaned headings at the bottom of a page.",
      weight: 3,
    },
    {
      id: "legible",
      criterion:
        "Body text stays readable (roughly >= 10pt); nothing is clipped, truncated, or overlapping.",
      weight: 2,
    },
    {
      id: "consistent-numbering",
      criterion:
        "Paragraph numbers are sequential and rendered in bold before each paragraph text.",
      weight: 1,
    },
  ],
  editableScope: {
    fields: [
      "design",
      "fonts",
      "fontFamily",
      "fontSize",
      "lineHeight",
      "pageMargin",
    ],
    notes:
      "Presentation only — font, sizing, spacing, design tokens. NEVER the document content (parts, paragraphs, tables, annexes, title, caseReference, confidentiality): the legal substance is fixed input, not something to rewrite while tuning layout.",
  },
  apply(input: LegalInput, edit: Edit): LegalInput {
    switch (edit.path) {
      case "design":
        return { ...input, design: z.string().min(1).parse(edit.value) }
      case "fonts":
        return {
          ...input,
          fonts: z.enum(["link", "embed", "none"]).parse(edit.value),
        }
      case "fontFamily":
        return { ...input, fontFamily: z.string().min(1).parse(edit.value) }
      case "fontSize":
        return { ...input, fontSize: z.string().min(1).parse(edit.value) }
      case "lineHeight":
        return { ...input, lineHeight: z.string().min(1).parse(edit.value) }
      case "pageMargin":
        return { ...input, pageMargin: z.string().min(1).parse(edit.value) }
      default:
        throw new Error(
          `[plugin-legal] edit path "${edit.path}" is outside editableScope {design, fonts, fontFamily, fontSize, lineHeight, pageMargin}`
        )
    }
  },
}

export const legalPlugin: CanvakitPlugin<LegalInput> = {
  type: "legal",
  input: legalInputSchema,
  output: "pdf",
  async render(input: LegalInput, ctx: PluginContext): Promise<Artifact> {
    const res = await exportCanvas(await buildExportInput(input, ctx), {
      ...PLAIN,
      format: "pdf",
    })
    return {
      bytes: Buffer.from(res.bytes),
      format: "pdf",
      filename: outputFilename(input),
    }
  },
  async preview(input: LegalInput, ctx: PluginContext): Promise<Buffer> {
    const res = await exportCanvas(await buildExportInput(input, ctx), {
      ...PLAIN,
      format: "png",
    })
    return Buffer.from(res.bytes)
  },
  refine,
}
