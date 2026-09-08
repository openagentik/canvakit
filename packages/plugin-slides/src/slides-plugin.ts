import { promises as fsPromises } from "node:fs"
import { basename, extname, resolve as resolvePath } from "node:path"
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
import { readText, type FilesystemLike } from "@canvakit/core"
import { createNodeFs } from "./node-fs.js"

async function resolveDataPath(
  fs: FilesystemLike,
  templatePath: string,
  dataPath: string
): Promise<string> {
  const stripped = dataPath.replace(/^\/+/, "")
  if (await fs.exists(stripped)) return `/${stripped}`
  const slash = templatePath.lastIndexOf("/")
  const templateDir = slash >= 0 ? templatePath.slice(0, slash) : ""
  const templateRel = templateDir ? `${templateDir}/${stripped}` : stripped
  if (await fs.exists(templateRel)) return stripped
  throw new Error(
    `slides dataPath not found: "${dataPath}" — looked cwd-relative ` +
      `("${stripped}") and template-relative ("${templateRel}"). Pass a ` +
      `cwd-relative or template-relative path to the data JSON.`
  )
}

export const FETCH_FONT_FACES_EXTRA_KEY = "slides.fetchFontFaces"

function isFetchFontFaces(value: unknown): value is FetchFontFaces {
  return typeof value === "function"
}

function extractFontFetcher(ctx: PluginContext): FetchFontFaces | undefined {
  const raw = ctx.extra?.[FETCH_FONT_FACES_EXTRA_KEY]
  return isFetchFontFaces(raw) ? raw : undefined
}

export const slidesInputSchema = z.object({
  templatePath: z.string().min(1),
  dataPath: z.string().min(1).optional(),
  design: z.string().min(1).optional(),
  fonts: z.enum(["link", "embed", "none"]).optional(),
  variables: z.record(z.string(), z.unknown()).optional(),
})

export type SlidesInput = z.infer<typeof slidesInputSchema>

export async function buildExportInput(
  input: SlidesInput,
  ctx: PluginContext
): Promise<ExportCanvasInput> {
  const cwd = ctx.cwd ?? process.cwd()
  const filesystem = createNodeFs(cwd)

  let template = await readText(filesystem, input.templatePath)

  if (input.dataPath) {
    const resolved = await resolveDataPath(
      filesystem,
      input.templatePath,
      input.dataPath
    )
    const pathRe = /(\n[ \t]*path:[ \t]*)(["']?)[^"'\n]+\2/
    if (!pathRe.test(template)) {
      throw new Error(
        `dataPath set but no "path:" frontmatter line to rewrite in ${input.templatePath}`
      )
    }
    template = template.replace(pathRe, `$1"${resolved}"`)
  }

  const variables: Record<string, unknown> = { ...(input.variables ?? {}) }

  const fetchFontFaces = extractFontFetcher(ctx)
  const extensions = [
    designkitExtension({
      fonts: (input.fonts ?? "embed") as FontMode,
      ...(input.design ? { overrideDesign: input.design } : {}),
      ...(fetchFontFaces ? { fetchFontFaces } : {}),
    }),
  ]

  return {
    template,
    templatePath: input.templatePath,
    filesystem,
    variables,
    extensions,
  }
}

const PLAIN: Pick<ExportOptions, "medium"> = { medium: "web" }

function outputFilename(templatePath: string): string {
  const base = basename(templatePath, extname(templatePath))
  return `${base.replace(/\.canvakit$/, "")}.pdf`
}

const refine: RefineCapability<SlidesInput> = {
  rubric: [
    {
      id: "legible",
      criterion:
        "Body text is legible at the rendered size (no smaller than ~10px at 100% scale); nothing is clipped or overlapping.",
      weight: 3,
    },
    {
      id: "hierarchy",
      criterion:
        "Each slide has a clear visual hierarchy: the title stands out from the body text; subtitle/body are distinct.",
      weight: 2,
    },
    {
      id: "density",
      criterion:
        "Slides are not overcrowded — each slide communicates one idea with concise text that fits comfortably on the page.",
      weight: 2,
    },
    {
      id: "theme-consistent",
      criterion:
        "Every colour, background, border, and font-family comes from the active designkit — no off-theme hardcoded values leaking through.",
      weight: 1,
    },
  ],
  editableScope: {
    fields: ["design", "fonts", "variables"],
    notes:
      "Presentation only — the designkit ref, font mode, and presentational --var overrides. NEVER the slide content (dataPath / the deck's prose): slide text is fixed input, not something to invent while tuning layout.",
  },
  apply(input: SlidesInput, edit: Edit): SlidesInput {
    switch (edit.path) {
      case "design":
        return { ...input, design: z.string().min(1).parse(edit.value) }
      case "fonts":
        return {
          ...input,
          fonts: z.enum(["link", "embed", "none"]).parse(edit.value),
        }
      default: {
        if (edit.path.startsWith("variables.")) {
          const key = edit.path.slice("variables.".length)
          if (key.length === 0) {
            throw new Error(
              `[plugin-slides] edit path "${edit.path}" has an empty variable key`
            )
          }
          return {
            ...input,
            variables: { ...(input.variables ?? {}), [key]: edit.value },
          }
        }
        throw new Error(
          `[plugin-slides] edit path "${edit.path}" is outside editableScope ` +
            `{design, fonts, variables.*}`
        )
      }
    }
  },
}

export const slidesPlugin: CanvakitPlugin<SlidesInput> = {
  type: "slides",
  input: slidesInputSchema,
  output: "pdf",
  async render(input: SlidesInput, ctx: PluginContext): Promise<Artifact> {
    const res = await exportCanvas(await buildExportInput(input, ctx), {
      ...PLAIN,
      format: "pdf",
    })
    return {
      bytes: Buffer.from(res.bytes),
      format: "pdf",
      filename: outputFilename(input.templatePath),
    }
  },
  async preview(input: SlidesInput, ctx: PluginContext): Promise<Buffer> {
    const res = await exportCanvas(await buildExportInput(input, ctx), {
      ...PLAIN,
      format: "png",
    })
    return Buffer.from(res.bytes)
  },
  refine,
}
