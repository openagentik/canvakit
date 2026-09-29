/**
 * The `template_document` output-type plugin — a DECLARATIVE canvakit plugin
 * for structured, reusable fillable documents (forms, worksheets, project
 * templates) built from a fixed vocabulary of five primitives (see
 * `field-schema.ts`): blank fill-lines, checkbox groups, tables, hints, and
 * image placeholders.
 *
 * Separates CONTENT (sections + fields — the document's structure) from
 * PRESENTATION (design tokens, fonts, margins). The refine boundary enforces
 * this: `apply` may touch presentation, never content.
 *
 * Renders to a paginated A4 PDF: a table of contents (heading text only, no
 * page-number cross-referencing — unreliable in Chrome's native print
 * pagination), one page per section, `page-break-inside: avoid` on tables.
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
import { designkitExtension } from "@canvakit/designkit"
import { createNodeFs } from "./node-fs.js"
import {
  templateDocumentInputSchema,
  type Field,
  type Section,
  type TemplateDocumentInput,
} from "./field-schema.js"

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function renderBlankLines(lines: number, value?: string): string {
  // A filled value flows onto the same ruled lines: one rendered line per
  // source line, padded with empty rules up to the template's `lines` so a
  // short answer still shows the remaining writing space.
  const filledLines = value ? value.split("\n") : []
  const total = Math.max(lines, filledLines.length)
  const rows: string[] = []
  for (let i = 0; i < total; i++) {
    const text = filledLines[i]
    rows.push(
      text !== undefined
        ? `<div class="blank-line filled">${escapeHtml(text)}</div>`
        : `<div class="blank-line"></div>`
    )
  }
  return `<div class="blank-lines">${rows.join("\n")}</div>`
}

function renderBlank(field: Extract<Field, { type: "blank" }>): string {
  const parts: string[] = [
    `<div class="field field-blank">`,
    `<div class="field-label">${escapeHtml(field.label)}</div>`,
    renderBlankLines(field.lines, field.value),
  ]
  if (field.hint) {
    parts.push(`<p class="field-hint">${escapeHtml(field.hint)}</p>`)
  }
  parts.push(`</div>`)
  return parts.join("\n")
}

function renderCheckboxGroup(
  field: Extract<Field, { type: "checkbox_group" }>
): string {
  const checked = new Set(field.checked ?? [])
  const box = (isChecked: boolean) =>
    `<span class="checkbox-box${isChecked ? " checked" : ""}"></span>`
  const options = field.options
    .map(
      opt =>
        `<span class="checkbox-option">${box(checked.has(opt))}${escapeHtml(opt)}</span>`
    )
    .join("\n")
  // A checked entry naming no declared option rides the "Other:" slot,
  // rendered as a filled Other line — the author's data is ground truth once
  // a value exists, `allowOther` only governs the blank form.
  const otherValues = [...checked].filter(opt => !field.options.includes(opt))
  const other =
    otherValues.length > 0
      ? otherValues
          .map(
            v =>
              `<span class="checkbox-option checkbox-other">${box(true)}Other: ${escapeHtml(v)}</span>`
          )
          .join("\n")
      : field.allowOther
        ? `<span class="checkbox-option checkbox-other"><span class="checkbox-box"></span>Other: <span class="inline-blank"></span></span>`
        : ""
  return `<div class="field field-checkbox-group">
<div class="field-label">${escapeHtml(field.label)}</div>
<div class="checkbox-row">
${options}
${other}
</div>
</div>`
}

function renderTable(field: Extract<Field, { type: "table" }>): string {
  const ths = field.headers.map(h => `<th>${escapeHtml(h)}</th>`).join("")
  const emptyCells = field.headers.map(() => `<td>&nbsp;</td>`).join("")
  // Filled values replace the empty grid row-for-row: each provided row is
  // padded to the header count, and the grid grows past `rows` if the data
  // needs more space (the template's count is a floor, not a ceiling).
  const filled = field.values ?? []
  const rowCount = Math.max(field.rows, filled.length)
  const rows = Array.from({ length: rowCount }, (_, i) => {
    const row = filled[i]
    if (!row) return `<tr>${emptyCells}</tr>`
    const cells = field.headers
      .map((_header, c) => `<td>${escapeHtml(row[c] ?? "") || "&nbsp;"}</td>`)
      .join("")
    return `<tr>${cells}</tr>`
  }).join("\n")
  const label = field.label
    ? `<div class="field-label">${escapeHtml(field.label)}</div>`
    : ""
  return `<div class="field field-table">
${label}
<table>
<thead><tr>${ths}</tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div>`
}

function renderHint(field: Extract<Field, { type: "hint" }>): string {
  return `<p class="standalone-hint"><span class="hint-marker">e.g.</span> ${escapeHtml(field.text)}</p>`
}

function renderImagePlaceholder(
  field: Extract<Field, { type: "image_placeholder" }>
): string {
  const imageBox = field.src
    ? `<div class="image-box has-image"><img src="${escapeHtml(field.src)}" alt="${escapeHtml(field.label)}"></div>`
    : `<div class="image-box"><span class="image-box-label">${escapeHtml(field.label)}</span></div>`
  const parts: string[] = [
    `<div class="field field-image-placeholder">`,
    `<div class="field-label">${escapeHtml(field.label)}</div>`,
    imageBox,
    renderBlank({
      type: "blank",
      label: field.captionLabel,
      lines: 1,
      value: field.caption,
    }),
  ]
  if (field.descriptionLabel) {
    parts.push(
      renderBlank({
        type: "blank",
        label: field.descriptionLabel,
        lines: 2,
        value: field.description,
      })
    )
  }
  parts.push(`</div>`)
  return parts.join("\n")
}

function renderField(field: Field): string {
  switch (field.type) {
    case "blank":
      return renderBlank(field)
    case "checkbox_group":
      return renderCheckboxGroup(field)
    case "table":
      return renderTable(field)
    case "hint":
      return renderHint(field)
    case "image_placeholder":
      return renderImagePlaceholder(field)
  }
}

function renderSection(section: Section, index: number): string {
  const parts: string[] = [
    `<section class="tpl-section"${index > 0 ? ' style="page-break-before: always;"' : ""}>`,
    `<h2>${escapeHtml(section.heading)}</h2>`,
  ]
  if (section.purpose) {
    parts.push(`<p class="section-purpose">${escapeHtml(section.purpose)}</p>`)
  }
  for (const field of section.fields) {
    parts.push(renderField(field))
  }
  parts.push(`</section>`)
  return parts.join("\n")
}

function renderToc(sections: Section[]): string {
  const items = sections
    .map(s => `<li>${escapeHtml(s.heading)}</li>`)
    .join("\n")
  return `<nav class="toc"><ol>${items}</ol></nav>`
}

export function buildHtml(input: TemplateDocumentInput): string {
  const fontFamily =
    input.fontFamily ?? "'Inter', system-ui, -apple-system, sans-serif"
  const fontSize = input.fontSize ?? "10.5pt"
  const pageMargin = input.pageMargin ?? "2cm 2.2cm"

  const sections = input.sections
    .map((section, i) => renderSection(section, i))
    .join("\n")

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
:root {
  /* White, deliberately. Chrome never paints the canvas background into the
     @page margin area, so any tint here renders as a coloured band inside a
     white frame. Zeroing the @page margin fixes the bleed but kills the
     @bottom-* margin boxes (page numbering), which a submitted ZIMSEC script
     needs. Warmth is carried by --color-surface and the ruling instead. */
  --color-background: #FFFFFF;
  --color-surface: #F2F0EC;
  --color-ink: #1C1B22;
  --color-ink-muted: #6B6878;
  --color-accent: #6E56CF;
  --color-border: #E7E4DD;
  --color-rule: #D9D5CC;
  /* Writing-line pitch. Ruled blanks paint one rule per pitch and set
     line-height to match, so a value that WRAPS still lands on a rule —
     see .blank-lines. Changing this re-flows every fillable field. */
  --rule-pitch: 2.05em;
  --font-h1-family: "Fraunces", Georgia, ui-serif, serif;
  --font-body-family: "Inter", system-ui, -apple-system, sans-serif;
}

@page {
  size: A4;
  margin: ${pageMargin};
  @bottom-center {
    content: counter(page) " / " counter(pages);
    font-size: 8.5pt;
    color: var(--color-ink-muted, #6B6878);
  }
  @bottom-right {
    content: "Template by Simone";
    font-size: 8pt;
    color: var(--color-ink-muted, #6B6878);
  }
}

* { box-sizing: border-box; }
/* Chrome drops background paint in print by default: without this the page
   tint AND the ruled-line gradients vanish from the PDF. */
*, html, body {
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
/* The tint must sit on html, not just body: body's box stops at the @page
   margin, which left the 2cm frame white against a cream content band. */
html, body { margin: 0; padding: 0; background: var(--color-background, #FBFAF8); }
body {
  font-family: ${fontFamily};
  font-size: ${fontSize};
  color: var(--color-ink, #1C1B22);
  line-height: 1.5;
}

h1.doc-title {
  font-family: var(--font-h1-family, "Fraunces", Georgia, ui-serif, serif);
  font-size: 22pt;
  font-weight: 600;
  margin: 0 0 0.25em;
  color: var(--color-ink, #1C1B22);
}
p.doc-subtitle {
  font-size: 12pt;
  color: var(--color-ink-muted, #6B6878);
  margin: 0 0 1.5em;
}

.toc {
  margin: 1.5em 0 2em;
  padding: 1em 1.25em;
  border: 1px solid var(--color-border, #E7E4DD);
  border-radius: 8px;
  background: var(--color-surface, #F2F0EC);
}
.toc ol {
  margin: 0;
  padding-left: 1.25em;
}
.toc li {
  margin: 0.2em 0;
}

.tpl-section h2 {
  font-family: var(--font-h1-family, "Fraunces", Georgia, ui-serif, serif);
  font-size: 15pt;
  font-weight: 600;
  /* Every section after the first starts a page (page-break-before), where a
     top margin stacks on the @page margin. Spacing is carried by the section
     instead, so a page opens flush against its own margin. */
  margin: 0 0 0.4em;
  padding-bottom: 0.2em;
  border-bottom: 1.5px solid var(--color-accent, #6E56CF);
  color: var(--color-ink, #1C1B22);
  page-break-after: avoid;
}
.section-purpose {
  color: var(--color-ink-muted, #6B6878);
  font-style: italic;
  margin: 0 0 1em;
}

.field {
  margin: 0 0 1.25em;
  page-break-inside: avoid;
}
.field-label {
  font-weight: 600;
  margin-bottom: 0.4em;
  color: var(--color-ink, #1C1B22);
}
.field-hint {
  font-style: italic;
  color: var(--color-ink-muted, #6B6878);
  font-size: 0.9em;
  margin: 0.3em 0 0;
}

/* Ruled paper, not per-row borders. The rules are ONE repeating gradient on
   the container, and every row is an exact multiple of the pitch, so a value
   that wraps to N visual lines occupies N rules and stays on them. A
   per-row border-bottom cannot do this: it draws one rule under a wrapped
   two-line row, which is what made filled text float off the ruling. */
.blank-lines {
  display: flex;
  flex-direction: column;
  background-image: repeating-linear-gradient(
    to bottom,
    transparent 0,
    transparent calc(var(--rule-pitch) - 1.2px),
    var(--color-rule, #D9D5CC) calc(var(--rule-pitch) - 1.2px),
    var(--color-rule, #D9D5CC) var(--rule-pitch)
  );
}
.blank-line {
  min-height: var(--rule-pitch);
  line-height: var(--rule-pitch);
}

.checkbox-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4em 1.5em;
}
.checkbox-option {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
}
.checkbox-box {
  display: inline-block;
  width: 0.9em;
  height: 0.9em;
  border: 1.5px solid var(--color-ink, #1C1B22);
  flex-shrink: 0;
}
.checkbox-box.checked {
  background: var(--color-ink, #1C1B22);
  box-shadow: inset 0 0 0 0.15em var(--color-background, #FBFAF8);
}
.checkbox-other { gap: 0.4em; }
.inline-blank {
  display: inline-block;
  width: 8em;
  border-bottom: 1.5px dotted var(--color-border, #C9C5BB);
}

table {
  width: 100%;
  border-collapse: collapse;
  margin: 0.5em 0;
  page-break-inside: avoid;
}
th, td {
  border: 1px solid var(--color-border, #E7E4DD);
  padding: 0.5em 0.6em;
  text-align: left;
}
th {
  background: var(--color-surface, #F2F0EC);
  font-weight: 600;
}
td { min-height: 2em; }

.standalone-hint {
  font-style: italic;
  color: var(--color-ink-muted, #6B6878);
  /* Flush left with the field labels below it — the old 1em indent made the
     "e.g." line hang right of every label on the page. */
  margin: 0 0 1.25em;
}
.hint-marker {
  font-weight: 600;
  margin-right: 0.3em;
}

.image-box {
  border: 2px dashed var(--color-border, #C9C5BB);
  min-height: 10em;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 0.75em;
  border-radius: 8px;
}
.image-box-label {
  color: var(--color-ink-muted, #6B6878);
  font-style: italic;
  text-align: center;
  padding: 0 1em;
}
.image-box.has-image {
  border-style: solid;
  border-color: var(--color-border, #E7E4DD);
}
.image-box img {
  max-width: 100%;
  max-height: 18em;
  object-fit: contain;
  border-radius: 6px;
}
</style>
</head>
<body>
<h1 class="doc-title">${escapeHtml(input.title)}</h1>
${input.subtitle ? `<p class="doc-subtitle">${escapeHtml(input.subtitle)}</p>` : ""}
${renderToc(input.sections)}
${sections}
</body>
</html>`
}

export async function buildExportInput(
  input: TemplateDocumentInput,
  ctx: PluginContext
): Promise<ExportCanvasInput> {
  const cwd = ctx.cwd ?? process.cwd()
  const filesystem = createNodeFs(cwd)
  const html = buildHtml(input)

  const extensions = [
    designkitExtension({
      ...(input.design ? { overrideDesign: input.design } : {}),
    }),
  ]

  return {
    template: html,
    templatePath: "template-document.html",
    filesystem,
    variables: {},
    extensions,
  }
}

const PLAIN: Pick<ExportOptions, "medium"> = { medium: "web" }

function outputFilename(input: TemplateDocumentInput): string {
  const slug = input.title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return `${slug || "template-document"}.pdf`
}

const refine: RefineCapability<TemplateDocumentInput> = {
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
  ],
  editableScope: {
    fields: ["design", "fontFamily", "fontSize", "pageMargin"],
    notes:
      "Presentation only — design tokens, font, sizing, page margins. NEVER the document content (sections, fields, title, subtitle): the document structure is fixed input, not something to rewrite while tuning layout.",
  },
  apply(input: TemplateDocumentInput, edit: Edit): TemplateDocumentInput {
    switch (edit.path) {
      case "design":
        return { ...input, design: z.string().min(1).parse(edit.value) }
      case "fontFamily":
        return { ...input, fontFamily: z.string().min(1).parse(edit.value) }
      case "fontSize":
        return { ...input, fontSize: z.string().min(1).parse(edit.value) }
      case "pageMargin":
        return { ...input, pageMargin: z.string().min(1).parse(edit.value) }
      default:
        throw new Error(
          `[plugin-template-document] edit path "${edit.path}" is outside editableScope {design, fontFamily, fontSize, pageMargin}`
        )
    }
  },
}

export const templateDocumentPlugin: CanvakitPlugin<TemplateDocumentInput> = {
  type: "template_document",
  input: templateDocumentInputSchema,
  output: "pdf",
  async render(
    input: TemplateDocumentInput,
    ctx: PluginContext
  ): Promise<Artifact> {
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
  async preview(
    input: TemplateDocumentInput,
    ctx: PluginContext
  ): Promise<Buffer> {
    const res = await exportCanvas(await buildExportInput(input, ctx), {
      ...PLAIN,
      format: "png",
    })
    return Buffer.from(res.bytes)
  },
  refine,
}
