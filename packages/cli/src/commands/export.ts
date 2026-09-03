/**
 * `canvakit export` — render a canvakit template and write a downloadable
 * artifact (pdf / png / html / html-zip / text).
 *
 * Mirrors `canvakit render`'s source resolution (local disk for file/query,
 * `--context` fixtures for tool/static, `--var` overrides) and adds the export
 * layer from `@canvakit/export`. The template's `medium` / `page` frontmatter
 * supply the default format + geometry (a `medium: document` template exports a
 * paginated PDF without restating it).
 *
 * `--plain` bypasses the `document` cover + Table-of-Contents assembly and
 * renders a single-pass paginated PDF instead — page geometry (A4, margins) is
 * kept, the generated cover/contents pages are dropped. Handy for résumés,
 * one-pagers, and any short document that shouldn't carry a contents page.
 *
 * `--data <path>` overrides the path of the template's first `file` source —
 * a light way to point one template at different data sets (e.g. EN vs FR).
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import chalk from "chalk"
import {
  registerTool,
  _clearToolRegistry,
  parseByExtension,
} from "@canvakit/core"
import { resolvePhotoVariable } from "../photo.js"
import { exportCanvas, type ExportFormat } from "@canvakit/export"
import { designkitExtension, type FontMode } from "@canvakit/designkit"
import { createLocalFs } from "../local-fs.js"

const FONT_MODES: ReadonlySet<string> = new Set(["link", "embed", "none"])

const BINARY_FORMATS: ReadonlySet<string> = new Set(["pdf", "png", "html-zip"])
const KNOWN_FORMATS: ReadonlySet<string> = new Set([
  "pdf",
  "png",
  "html",
  "html-zip",
  "text",
])

export interface ExportOptions {
  vars: string[]
  context?: string
  output?: string
  format?: string
  data?: string
  plain?: boolean
  /**
   * Force a designkit ref for this render (e.g. `dk:atelier`), overriding the
   * template's `design:` frontmatter. Omit to honour the frontmatter hint.
   */
  design?: string
  /**
   * Font emission for the designkit bridge: `link` (Google Fonts <link>),
   * `embed` (inline @font-face, self-contained) or `none` (tokens only).
   * Default `embed` — keeps the PDF self-contained.
   */
  fonts?: string
  /**
   * Photo as a data-URI/URL, or a file path (absolute, cwd-relative, or
   * template-relative) to the real image — read + base64-embedded here so
   * a dossier's data JSON doesn't need to duplicate the base64 blob.
   */
  photo?: string
  /**
   * Print-time shrink-to-fit for `pdf` (0.1-2, forwarded to CDP
   * `Page.printToPDF`'s `scale` — the only thing that actually moves page
   * breaks). Falls back to a numeric `density` var (explicit `--var` or the
   * template's frontmatter default) when omitted.
   */
  scale?: string
  cwd?: string
}

export async function runExport(
  templatePath: string,
  options: ExportOptions
): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const absTemplate = path.resolve(cwd, templatePath)

  let templateRaw: string
  try {
    templateRaw = await fs.readFile(absTemplate, "utf-8")
  } catch (err) {
    console.error(
      chalk.red(`canvakit export: cannot read template ${absTemplate}:`),
      err instanceof Error ? err.message : err
    )
    return 1
  }

  // `--data path` swaps the first `file` source's `path:` in the frontmatter.
  // `kind: file` paths are always workspace-root-relative (see
  // `@canvakit/core`'s paths.ts) — an OS-absolute `--data` value would
  // silently get re-rooted under `cwd` if pushed through that pipeline
  // unchanged. So an absolute value bypasses the sandboxed workspace
  // filesystem entirely: read + parse it directly here and swap the
  // source to `kind: tool`, registering the parsed value under a
  // synthetic ref (the same escape hatch `--context` already uses).
  _clearToolRegistry()
  if (options.data) {
    const blockRe =
      /(\n([ \t]*)kind:[ \t]*(["']?)file\3\n\2path:[ \t]*)(["']?)[^"'\n]+\4/
    const match = templateRaw.match(blockRe)
    if (!match) {
      console.error(
        chalk.yellow(
          `canvakit export: --data given but no file source \`path:\` found to override`
        )
      )
    } else if (path.isAbsolute(options.data)) {
      const dataPath = options.data
      let raw: string
      try {
        raw = await fs.readFile(dataPath, "utf-8")
      } catch (err) {
        console.error(
          chalk.red(`canvakit export: cannot read --data ${dataPath}:`),
          err instanceof Error ? err.message : err
        )
        return 1
      }
      const parsed = parseByExtension(dataPath, raw)
      const ref = "cli:data-override"
      registerTool(ref, async () => parsed)
      const indent = match[2]
      templateRaw = templateRaw.replace(
        blockRe,
        `\n${indent}kind: tool\n${indent}ref: "${ref}"`
      )
    } else {
      templateRaw = templateRaw.replace(
        /(\n[ \t]*path:[ \t]*)(["']?)[^"'\n]+\2/,
        `$1"${options.data}"`
      )
    }
  }

  const format = resolveFormat(options.format, options.output)
  if (!KNOWN_FORMATS.has(format)) {
    console.error(
      chalk.red(
        `canvakit export: unknown --format "${format}" (expected: ${[...KNOWN_FORMATS].join(", ")})`
      )
    )
    return 1
  }
  if (BINARY_FORMATS.has(format) && !options.output) {
    console.error(
      chalk.red(`canvakit export: --output is required for --format ${format}`)
    )
    return 1
  }

  // `--var key=value` — JSON-parsed when possible, else string.
  const variables: Record<string, unknown> = {}
  for (const pair of options.vars) {
    const eq = pair.indexOf("=")
    if (eq < 0) {
      console.error(
        chalk.yellow(`skipping malformed --var "${pair}" (expected key=value)`)
      )
      continue
    }
    variables[pair.slice(0, eq)] = parseMaybeJson(pair.slice(eq + 1))
  }

  if (options.photo) {
    try {
      variables.photo = await resolvePhotoVariable(
        cwd,
        absTemplate,
        options.photo
      )
    } catch (err) {
      console.error(chalk.red(err instanceof Error ? err.message : String(err)))
      return 1
    }
  }

  // `--context data.json` registers a flat tool resolver per top-level key.
  if (options.context) {
    let context: unknown
    try {
      context = JSON.parse(
        await fs.readFile(path.resolve(cwd, options.context), "utf-8")
      )
    } catch (err) {
      console.error(
        chalk.red(
          `canvakit export: cannot read/parse --context ${options.context}:`
        ),
        err instanceof Error ? err.message : err
      )
      return 1
    }
    if (context && typeof context === "object" && !Array.isArray(context)) {
      for (const [ref, value] of Object.entries(
        context as Record<string, unknown>
      )) {
        registerTool(ref, async () => value)
      }
    }
  }

  if (options.fonts && !FONT_MODES.has(options.fonts)) {
    console.error(
      chalk.red(
        `canvakit export: unknown --fonts "${options.fonts}" (expected: ${[...FONT_MODES].join(", ")})`
      )
    )
    return 1
  }

  // Resolve the print-time shrink-to-fit scale: an explicit --scale wins;
  // else fall back to a numeric `density` var (the refine loop's existing
  // convention — an explicit `--var density=X` on THIS invocation only, not
  // the template's frontmatter default, since that only merges in later
  // inside `render()`). Only meaningful for pdf — page.scale doubles as the
  // PNG capture resolution for other formats, so don't let an unrelated
  // `density` value change screenshot sharpness.
  let pdfScale: number | undefined
  if (format === "pdf") {
    const raw = options.scale ?? variables.density
    const parsed = typeof raw === "string" ? Number(raw) : raw
    if (typeof parsed === "number" && Number.isFinite(parsed)) {
      if (parsed < 0.1 || parsed > 2) {
        console.error(
          chalk.red(
            `canvakit export: scale ${parsed} out of range (must be 0.1-2)`
          )
        )
        return 1
      }
      pdfScale = parsed
    }
  }

  const filesystem = createLocalFs(cwd)
  // Designkit bridge: honours the template's `design:` frontmatter (and
  // `--design` override), injecting the resolved token `:root` into <head> so
  // it wins over the template's `var(--x, fallback)` defaults. Self-contained
  // fonts (`embed`) by default so the exported PDF carries its own faces.
  const extensions = [
    designkitExtension({
      fonts: (options.fonts as FontMode | undefined) ?? "embed",
      ...(options.design ? { overrideDesign: options.design } : {}),
    }),
  ]
  // `--plain` opts out of the document cover/TOC assembly by rendering under the
  // `web` medium (single-pass renderer); the A4 `page` geometry from frontmatter
  // still flows through as `pageSpec`, so the paginated size is preserved.
  const res = await exportCanvas(
    {
      template: templateRaw,
      templatePath: path.relative(cwd, absTemplate),
      filesystem,
      variables,
      extensions,
    },
    {
      format: format as ExportFormat,
      ...(options.plain ? { medium: "web" as const } : {}),
      ...(pdfScale != null ? { page: { scale: pdfScale } } : {}),
    }
  )

  for (const warning of res.warnings ?? []) {
    console.error(chalk.yellow(`warning: ${warning}`))
  }
  for (const [name, status] of Object.entries(res.statuses ?? {})) {
    if (status.status === "ok") continue
    const color = status.status === "missing" ? chalk.yellow : chalk.red
    console.error(color(`  [${status.status}] ${name}: ${status.reason}`))
  }

  if (options.output) {
    const outPath = path.resolve(cwd, options.output)
    await fs.mkdir(path.dirname(outPath), { recursive: true })
    await fs.writeFile(outPath, res.bytes)
    console.error(
      chalk.green(`wrote ${outPath} (${format}, ${res.bytes.length} bytes)`)
    )
  } else {
    process.stdout.write(res.bytes)
  }

  const hasError = Object.values(res.statuses ?? {}).some(
    s => s.status === "error"
  )
  return hasError ? 2 : 0
}

/** Format precedence: explicit --format > output extension > pdf. */
function resolveFormat(format: string | undefined, output?: string): string {
  if (format) return format
  if (output) {
    const ext = path.extname(output).slice(1).toLowerCase()
    if (ext === "zip") return "html-zip"
    if (ext === "htm" || ext === "html") return "html"
    if (ext === "txt" || ext === "md") return "text"
    if (ext) return ext
  }
  return "pdf"
}

function parseMaybeJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}
