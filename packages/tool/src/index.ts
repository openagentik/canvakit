/**
 * @canvakit/tool — canvakit render as an agentproto primitive.
 *
 * The standalone deck renderer (`decks/<deck>/render.mjs`) is JS glue: it string-
 * swaps a theme path in a template's frontmatter and shells out to the
 * `canvakit` CLI. This package re-expresses the same capability as a proper
 * agentproto tool:
 *
 *   - `renderDeck(opts)`   — the plain async primitive (resolve template + data
 *                            + theme, then `exportCanvas` → a PDF on disk).
 *   - `render_deck`        — the AIP-14 TOOL contract (`defineTool`): identity,
 *                            input/output zod schemas, side-effect profile.
 *   - `renderDeckDriver`   — the AIP-30 builtin DRIVER (`defineDriver`) binding
 *                            the contract to `renderDeck` via `implementTool`.
 *
 * Vendor-neutral: no brand names live here. A "theme" is either a bare NAME
 * (resolved to `themes/<name>.theme.json` next to the template) or an explicit
 * path — brands like mozza/ferrari are only ever test inputs.
 */

import { promises as fs } from "node:fs"
import * as nodePath from "node:path"
import { z } from "zod"

import { exportCanvas, type ExportFormat } from "@canvakit/export"
import { designkitExtension, type FontMode } from "@canvakit/designkit"
import type { FilesystemEntry, FilesystemLike } from "@canvakit/core"

import { defineTool } from "@agentproto/tool"
import { defineDriver, implementTool } from "@agentproto/driver"

// ---------------------------------------------------------------------------
// filesystem — a minimal node-backed FilesystemLike, resolving every canvakit
// (forward-slash, root-relative) path against a base directory. Mirrors the
// CLI's `createLocalFs` without taking a dependency on the CLI package.
// ---------------------------------------------------------------------------

function nodeFilesystem(baseDir: string): FilesystemLike {
  const abs = nodePath.resolve(baseDir)
  const resolve = (p: string) => nodePath.resolve(abs, p.replace(/^\/+/, ""))
  return {
    async readFile(p) {
      return fs.readFile(resolve(p))
    },
    async writeFile(p, contents) {
      const full = resolve(p)
      await fs.mkdir(nodePath.dirname(full), { recursive: true })
      await fs.writeFile(full, contents)
    },
    async exists(p) {
      try {
        await fs.access(resolve(p))
        return true
      } catch {
        return false
      }
    },
    async readdir(p): Promise<ReadonlyArray<FilesystemEntry>> {
      try {
        const found = await fs.readdir(resolve(p), { withFileTypes: true })
        return found.map(e => ({
          name: e.name,
          type: e.isDirectory() ? "directory" : "file",
        }))
      } catch {
        return []
      }
    },
  }
}

// ---------------------------------------------------------------------------
// theme / data injection — point a named `file` source at a chosen path by
// rewriting its `path:` in the template frontmatter. Same effect as render.mjs
// (which regex-swaps the theme path), but scoped to a specific source key so it
// stays correct for any template following the `d`=data / `t`=theme convention.
// ---------------------------------------------------------------------------

/** True when a theme value is an explicit path rather than a bare brand name. */
function looksLikePath(theme: string): boolean {
  return theme.includes("/") || theme.toLowerCase().endsWith(".json")
}

/**
 * Resolve a theme value to a template-dir-relative path.
 *   - a bare NAME  → `themes/<name>.theme.json` (next to the template)
 *   - an explicit path (absolute or cwd-relative) → re-based onto the template
 *     directory, since canvakit resolves `file` sources from there.
 */
function resolveThemePath(theme: string, templateDir: string, cwd: string): string {
  if (!looksLikePath(theme)) return `themes/${theme}.theme.json`
  const abs = nodePath.resolve(cwd, theme)
  const rel = nodePath.relative(templateDir, abs)
  if (rel.startsWith("..") || nodePath.isAbsolute(rel)) {
    throw new Error(
      `renderDeck: theme path "${theme}" resolves outside the template directory ` +
        `(${templateDir}); themes must live under the template so canvakit can resolve them.`
    )
  }
  return rel.split(nodePath.sep).join("/")
}

/** Re-base an explicit data path (absolute/cwd-relative) onto the template dir. */
function resolveDataPath(data: string, templateDir: string, cwd: string): string {
  const abs = nodePath.resolve(cwd, data)
  const rel = nodePath.relative(templateDir, abs)
  if (rel.startsWith("..") || nodePath.isAbsolute(rel)) {
    throw new Error(
      `renderDeck: data path "${data}" resolves outside the template directory ` +
        `(${templateDir}); data must live under the template so canvakit can resolve it.`
    )
  }
  return rel.split(nodePath.sep).join("/")
}

/**
 * Rewrite the `path:` of a named `file` source in the template frontmatter.
 * Matches `<key>:` then the first following `path:` line at deeper indent,
 * preserving whatever quote style the author used.
 */
function swapSourcePath(
  templateRaw: string,
  sourceKey: string,
  newPath: string
): string {
  const re = new RegExp(
    `(\\n[ \\t]*${sourceKey}:[ \\t]*\\n(?:[ \\t]+[^\\n]*\\n)*?[ \\t]+path:[ \\t]*)(["']?)[^"'\\n]+\\2`
  )
  if (!re.test(templateRaw)) {
    throw new Error(
      `renderDeck: no \`${sourceKey}\` file source with a \`path:\` found in the template frontmatter`
    )
  }
  return templateRaw.replace(re, (_m, prefix: string, quote: string) => {
    const q = quote || '"'
    return `${prefix}${q}${newPath}${q}`
  })
}

// ---------------------------------------------------------------------------
// renderDeck — the plain primitive.
// ---------------------------------------------------------------------------

export interface RenderDeckOptions {
  /** Path to the canvakit template (`*.canvakit.html`), relative to `cwd`. */
  template: string
  /** Optional override for the data (`d`) source path (name or path). */
  data?: string
  /** Theme: a brand NAME (`themes/<name>.theme.json`) or an explicit path. */
  theme?: string
  /** Output PDF path, relative to `cwd`. Defaults to `<template>.pdf`. */
  out?: string
  /** Font emission for the designkit bridge. Default `embed` (self-contained). */
  fonts?: FontMode
  /** Base directory for relative paths. Defaults to `process.cwd()`. */
  cwd?: string
}

export interface RenderDeckResult {
  /** Absolute path of the written PDF. */
  path: string
  /** Byte length of the written PDF. */
  bytes: number
  /** Always `"pdf"`. */
  format: "pdf"
}

/**
 * Render a canvakit deck template to a PDF: inject the chosen theme (and data,
 * if overridden) into the template's `file` sources, then run the programmatic
 * `exportCanvas`. No temp file, no shell-out — the swap happens in memory and
 * sources resolve from the template's own directory.
 */
export async function renderDeck(
  opts: RenderDeckOptions
): Promise<RenderDeckResult> {
  const cwd = opts.cwd ?? process.cwd()
  const absTemplate = nodePath.resolve(cwd, opts.template)
  const templateDir = nodePath.dirname(absTemplate)

  let templateRaw: string
  try {
    templateRaw = await fs.readFile(absTemplate, "utf-8")
  } catch (err) {
    throw new Error(
      `renderDeck: cannot read template ${absTemplate}: ${
        err instanceof Error ? err.message : String(err)
      }`
    )
  }

  if (opts.data) {
    templateRaw = swapSourcePath(
      templateRaw,
      "d",
      resolveDataPath(opts.data, templateDir, cwd)
    )
  }

  if (opts.theme) {
    const themePath = resolveThemePath(opts.theme, templateDir, cwd)
    if (!(await exists(nodePath.join(templateDir, themePath)))) {
      throw new Error(`renderDeck: no theme at ${nodePath.join(templateDir, themePath)}`)
    }
    templateRaw = swapSourcePath(templateRaw, "t", themePath)
  }

  const filesystem = nodeFilesystem(templateDir)
  const extensions = [designkitExtension({ fonts: opts.fonts ?? "embed" })]

  const res = await exportCanvas(
    {
      // `templatePath` is the basename so `file` sources resolve from
      // `templateDir` (dirname("") === "" → the filesystem's own base).
      template: templateRaw,
      templatePath: nodePath.basename(absTemplate),
      filesystem,
      extensions,
    },
    { format: "pdf" satisfies ExportFormat }
  )

  const errored = Object.values(res.statuses ?? {}).find(s => s.status === "error")
  if (errored) {
    throw new Error(`renderDeck: source error [${errored.status}]: ${errored.reason}`)
  }

  const outPath = nodePath.resolve(
    cwd,
    opts.out ?? defaultOut(opts.template)
  )
  await fs.mkdir(nodePath.dirname(outPath), { recursive: true })
  await fs.writeFile(outPath, res.bytes)

  return { path: outPath, bytes: res.bytes.length, format: "pdf" }
}

function defaultOut(template: string): string {
  const base = nodePath.basename(template).replace(/\.canvakit\.html$/i, "").replace(/\.html$/i, "")
  return nodePath.join(nodePath.dirname(template), `${base || "deck"}.pdf`)
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// render_deck — the AIP-14 TOOL contract.
// ---------------------------------------------------------------------------

const renderDeckInput = z.object({
  template: z.string().describe("Path to the canvakit template (*.canvakit.html)."),
  data: z
    .string()
    .optional()
    .describe("Optional override for the data source path (name or path)."),
  theme: z
    .string()
    .optional()
    .describe("Theme: a brand NAME (→ themes/<name>.theme.json) or an explicit path."),
  out: z.string().optional().describe("Output PDF path. Defaults to <template>.pdf."),
})

const renderDeckOutput = z.object({
  path: z.string(),
  bytes: z.number(),
  format: z.literal("pdf"),
})

export type RenderDeckInput = z.infer<typeof renderDeckInput>
export type RenderDeckOutput = z.infer<typeof renderDeckOutput>

export const render_deck = defineTool<RenderDeckInput, RenderDeckOutput>({
  id: "render_deck",
  name: "render_deck",
  version: "0.1.0",
  description:
    "Render a canvakit deck template to a PDF, injecting a chosen theme (brand name or path) and optional data source. Wraps canvakit's programmatic render; writes the PDF and returns its path, byte size, and format.",
  inputSchema: renderDeckInput,
  outputSchema: renderDeckOutput,
  // Writes a PDF to the filesystem — a real side effect on the `file` class.
  mutates: ["file:out"],
  idempotent: true,
  costClass: "metered",
  tags: ["canvakit", "render", "pdf", "deck"],
})

// ---------------------------------------------------------------------------
// renderDeckDriver — the AIP-30 builtin DRIVER binding the contract to the body.
// ---------------------------------------------------------------------------

const renderDeckImpl = implementTool(render_deck, async ({ input }) =>
  renderDeck(input)
)

export const renderDeckDriver = defineDriver({
  id: "canvakit.render-deck.builtin",
  name: "canvakit render_deck (builtin)",
  version: "0.1.0",
  kind: "builtin",
  description:
    "In-process builtin provider for the render_deck contract, backed by @canvakit/export's programmatic render.",
  implements: [{ tool: "render_deck", version: "^0.1.0" }],
  implementations: [renderDeckImpl],
})
