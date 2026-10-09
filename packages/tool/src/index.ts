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
 *   - `renderIllustration(opts)` — the plain async primitive for a single
 *                            canvakit figure: template + a designkit kit (file
 *                            or ref) → a full-page PNG via the CDP renderer.
 *   - `render_illustration`      — the AIP-14 TOOL contract.
 *   - `renderIllustrationDriver` — the AIP-30 builtin DRIVER.
 *
 * Vendor-neutral: no brand names live here. A "theme" is either a bare NAME
 * (resolved to `themes/<name>.theme.json` next to the template) or an explicit
 * path — brands like mozza/ferrari are only ever test inputs.
 */

import { promises as fs } from "node:fs"
import * as nodePath from "node:path"
import { z } from "zod"

import {
  exportCanvas,
  cdpChromeRenderer,
  type ExportFormat,
} from "@canvakit/export"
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
function resolveThemePath(
  theme: string,
  templateDir: string,
  cwd: string
): string {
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
function resolveDataPath(
  data: string,
  templateDir: string,
  cwd: string
): string {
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
      throw new Error(
        `renderDeck: no theme at ${nodePath.join(templateDir, themePath)}`
      )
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

  const errored = Object.values(res.statuses ?? {}).find(
    s => s.status === "error"
  )
  if (errored) {
    throw new Error(
      `renderDeck: source error [${errored.status}]: ${errored.reason}`
    )
  }

  const outPath = nodePath.resolve(cwd, opts.out ?? defaultOut(opts.template))
  await fs.mkdir(nodePath.dirname(outPath), { recursive: true })
  await fs.writeFile(outPath, res.bytes)

  return { path: outPath, bytes: res.bytes.length, format: "pdf" }
}

function defaultOut(template: string): string {
  const base = nodePath
    .basename(template)
    .replace(/\.canvakit\.html$/i, "")
    .replace(/\.html$/i, "")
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
// renderIllustration — the plain primitive for a single canvakit figure.
// ---------------------------------------------------------------------------

/** Strip a leading `/` or `./` so a virtual/overlay path compares cleanly. */
function normalizeOverlayPath(p: string): string {
  return p.replace(/^\.\//, "").replace(/^\/+/, "")
}

/**
 * Wrap a filesystem so the virtual path `_design/<slug>.md` resolves to a kit
 * file's content, while every other path delegates to the inner filesystem.
 * This is how `kitFile` (an arbitrary `.design.md` anywhere under `cwd`) is
 * mounted for `designkitExtension({ overrideDesign: "kit:<slug>" })` without
 * copying it next to the template.
 *
 * @internal exported only so the test suite can exercise it directly.
 */
export function withDesignKitOverlay(
  inner: FilesystemLike,
  slug: string,
  content: string
): FilesystemLike {
  const virtual = `_design/${slug}.md`
  const matches = (p: string): boolean => normalizeOverlayPath(p) === virtual
  return {
    async readFile(p) {
      if (matches(p)) return content
      return inner.readFile(p)
    },
    async writeFile(p, contents) {
      return inner.writeFile(p, contents)
    },
    async exists(p) {
      if (matches(p)) return true
      return inner.exists(p)
    },
    async readdir(p, opts) {
      return inner.readdir(p, opts)
    },
  }
}

export interface RenderIllustrationOptions {
  /** Path to the canvakit template (`*.canvakit.html`), relative to `cwd`. */
  template: string
  /** Output PNG path, relative to `cwd`. Defaults to `<template dir>/<name>.png`. */
  out?: string
  /** Design kit FILE (a `.design.md`), relative to `cwd`. Mounted as `_design/<slug>.md` for this render only. */
  kitFile?: string
  /** Explicit designkit ref (`kit:<slug>`, `dk:<preset>`, `ws:<path>`). Ignored when `kitFile` is set. */
  design?: string
  /** Template variables (frontmatter `variables` overrides). */
  variables?: Record<string, string>
  /** Device scale factor for the screenshot. Default 2. */
  scale?: number
  /** Font emission. Default `link` (Google Fonts). */
  fonts?: FontMode
  /** Base directory for relative paths. Defaults to `process.cwd()`. */
  cwd?: string
}

export interface RenderIllustrationResult {
  /** Absolute path of the written PNG. */
  path: string
  /** Byte length of the written PNG. */
  bytes: number
  /** Pixel width, read from the PNG IHDR chunk. */
  width: number
  /** Pixel height, read from the PNG IHDR chunk. */
  height: number
  /** Always `"png"`. */
  format: "png"
}

function defaultIllustrationOut(template: string): string {
  const base = nodePath
    .basename(template)
    .replace(/\.canvakit\.html$/i, "")
    .replace(/\.html$/i, "")
  return nodePath.join(nodePath.dirname(template), `${base || "figure"}.png`)
}

/** Read width/height from a PNG's IHDR chunk (always the first chunk, at byte 16/20). */
export function readPngDimensions(buf: Buffer): {
  width: number
  height: number
} {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

/**
 * Render a single canvakit figure template to a full-page PNG at 2x (default),
 * styled by a designkit kit file or ref. Unlike `renderDeck` (which swaps a
 * `file` source's `path:`), styling here goes entirely through the designkit
 * context extension's `overrideDesign` — no frontmatter rewriting.
 */
export async function renderIllustration(
  opts: RenderIllustrationOptions
): Promise<RenderIllustrationResult> {
  const cwd = opts.cwd ?? process.cwd()
  const absTemplate = nodePath.resolve(cwd, opts.template)
  const templateDir = nodePath.dirname(absTemplate)

  let templateRaw: string
  try {
    templateRaw = await fs.readFile(absTemplate, "utf-8")
  } catch (err) {
    throw new Error(
      `renderIllustration: cannot read template ${absTemplate}: ${
        err instanceof Error ? err.message : String(err)
      }`
    )
  }

  let filesystem: FilesystemLike = nodeFilesystem(templateDir)
  let design: string | undefined = opts.design
  if (opts.kitFile) {
    const absKitFile = nodePath.resolve(cwd, opts.kitFile)
    let kitContent: string
    try {
      kitContent = await fs.readFile(absKitFile, "utf-8")
    } catch (err) {
      throw new Error(
        `renderIllustration: cannot read kitFile ${absKitFile}: ${
          err instanceof Error ? err.message : String(err)
        }`
      )
    }
    const slug = nodePath
      .basename(opts.kitFile)
      .replace(/\.design\.md$/i, "")
      .replace(/\.md$/i, "")
    if (!slug) {
      // The `kit:` scheme resolver only warns and falls through to "no
      // design" on an empty slug (registry.ts) — reject it loudly here
      // instead, since no caller ever *means* to pass a kitFile whose
      // basename reduces to nothing. A kitFile with no frontmatter, by
      // contrast, is a documented-valid prose-only design (parse.ts) and
      // must NOT be rejected here.
      throw new Error(
        `renderIllustration: kitFile ${absKitFile} has no usable slug (its basename reduces to an empty string)`
      )
    }
    filesystem = withDesignKitOverlay(filesystem, slug, kitContent)
    design = `kit:${slug}`
  }

  const extensions = [
    designkitExtension({
      fonts: opts.fonts ?? "link",
      ...(design ? { overrideDesign: design } : {}),
    }),
  ]

  const res = await exportCanvas(
    {
      template: templateRaw,
      templatePath: nodePath.basename(absTemplate),
      filesystem,
      extensions,
      variables: opts.variables ?? {},
    },
    {
      format: "png" satisfies ExportFormat,
      renderer: cdpChromeRenderer(),
      page: { scale: opts.scale ?? 2 },
    }
  )

  const errored = Object.values(res.statuses ?? {}).find(
    s => s.status === "error"
  )
  if (errored) {
    throw new Error(
      `renderIllustration: source error [${errored.status}]: ${errored.reason}`
    )
  }

  const outPath = nodePath.resolve(
    cwd,
    opts.out ?? defaultIllustrationOut(opts.template)
  )
  await fs.mkdir(nodePath.dirname(outPath), { recursive: true })
  await fs.writeFile(outPath, res.bytes)

  const { width, height } = readPngDimensions(res.bytes)

  return {
    path: outPath,
    bytes: res.bytes.length,
    width,
    height,
    format: "png",
  }
}

// ---------------------------------------------------------------------------
// render_deck — the AIP-14 TOOL contract.
// ---------------------------------------------------------------------------

const renderDeckInput = z.object({
  template: z
    .string()
    .describe("Path to the canvakit template (*.canvakit.html)."),
  data: z
    .string()
    .optional()
    .describe("Optional override for the data source path (name or path)."),
  theme: z
    .string()
    .optional()
    .describe(
      "Theme: a brand NAME (→ themes/<name>.theme.json) or an explicit path."
    ),
  out: z
    .string()
    .optional()
    .describe("Output PDF path. Defaults to <template>.pdf."),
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

// ---------------------------------------------------------------------------
// render_illustration — the AIP-14 TOOL contract.
// ---------------------------------------------------------------------------

const renderIllustrationInput = z.object({
  template: z
    .string()
    .describe("Path to the canvakit template (*.canvakit.html)."),
  out: z
    .string()
    .optional()
    .describe("Output PNG path. Defaults to <template dir>/<name>.png."),
  kitFile: z
    .string()
    .optional()
    .describe(
      "Design kit FILE (a .design.md), relative to cwd. Mounted as _design/<slug>.md for this render only."
    ),
  design: z
    .string()
    .optional()
    .describe(
      "Explicit designkit ref (kit:<slug>, dk:<preset>, ws:<path>). Ignored when kitFile is set."
    ),
  variables: z
    .record(z.string(), z.string())
    .optional()
    .describe("Template variables (frontmatter variables overrides)."),
  scale: z
    .number()
    .min(1)
    .max(4)
    .optional()
    .describe("Device scale factor for the screenshot. Default 2."),
})

const renderIllustrationOutput = z.object({
  path: z.string().describe("Absolute path of the written PNG."),
  bytes: z.number().describe("Byte length of the written PNG."),
  width: z.number().describe("Pixel width, read from the PNG IHDR chunk."),
  height: z.number().describe("Pixel height, read from the PNG IHDR chunk."),
  format: z.literal("png"),
})

export type RenderIllustrationInput = z.infer<typeof renderIllustrationInput>
export type RenderIllustrationOutput = z.infer<typeof renderIllustrationOutput>

export const render_illustration = defineTool<
  RenderIllustrationInput,
  RenderIllustrationOutput
>({
  id: "render_illustration",
  name: "render_illustration",
  version: "0.1.0",
  description:
    "Render a canvakit HTML template to a PNG figure (full page, 2x), styled by a designkit kit file or ref. Returns path, size in bytes and pixel dimensions.",
  inputSchema: renderIllustrationInput,
  outputSchema: renderIllustrationOutput,
  mutates: ["file:out"],
  idempotent: true,
  costClass: "metered",
  tags: ["canvakit", "designkit", "render", "png", "illustration", "figure"],
})

// ---------------------------------------------------------------------------
// renderIllustrationDriver — the AIP-30 builtin DRIVER binding the contract.
// ---------------------------------------------------------------------------

const renderIllustrationImpl = implementTool(
  render_illustration,
  async ({ input }) => renderIllustration(input)
)

export const renderIllustrationDriver = defineDriver({
  id: "canvakit.render-illustration.builtin",
  name: "canvakit render_illustration (builtin)",
  version: "0.1.0",
  kind: "builtin",
  description:
    "In-process builtin provider for the render_illustration contract, backed by @canvakit/export's programmatic render over the CDP Chrome renderer.",
  implements: [{ tool: "render_illustration", version: "^0.1.0" }],
  implementations: [renderIllustrationImpl],
})
