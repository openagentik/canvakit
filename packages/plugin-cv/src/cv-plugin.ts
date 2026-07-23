/**
 * The `cv` output-type plugin — a DECLARATIVE canvakit plugin.
 *
 * "Declarative" (see `@canvakit/agent`'s plugin tiers): `render` is just
 * `exportCanvas` over a Mustache template + a data source, no bespoke pipeline.
 * The plugin OWNS its I/O (the `CvInput` shape below) and its quality rubric,
 * and taps the shared engine for `generate` / `refine`. It renders a résumé to
 * a single-page A4 PDF — the same output the CLI produces for
 * `templates/cv/cv-onepage.canvakit.html`, but as a registrable plugin type.
 *
 * The refine boundary is the important part: `apply` may only touch
 * PRESENTATION (designkit ref, font mode, the photo, presentational `--var`s).
 * It can never rewrite the CV's data content — a person's job history is fixed
 * input, not something an agent gets to invent while "improving" the layout.
 */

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

/**
 * Resolve an externally-supplied `dataPath` override to a frontmatter `path:`
 * value the source resolver will actually find. Unlike the template's OWN
 * frontmatter source (which is authored template-relative, and stays so), a
 * caller-supplied `dataPath` is a NATURAL path — most often cwd/repo-relative
 * — so we try it that way first (fs-root-relative, so the source resolver
 * ignores the template's base dir), then fall back to template-relative, and
 * THROW loudly when neither exists rather than letting the `cv` source
 * silently yield nothing (a blank, themed-but-empty PDF).
 *
 * Only cwd-relative and template-relative paths are actually reachable —
 * `createNodeFs` roots every path at the process cwd and STRIPS any leading
 * slash before joining, so a `/`-prefixed value never escapes cwd (e.g.
 * `/etc/x` resolves to `<cwd>/etc/x`, not the OS root). A genuine
 * OS-absolute path outside cwd is not supported; don't claim it is.
 */
async function resolveDataPath(
  fs: FilesystemLike,
  templatePath: string,
  dataPath: string
): Promise<string> {
  const stripped = dataPath.replace(/^\/+/, "")
  // 1. cwd-relative.
  if (await fs.exists(stripped)) return `/${stripped}`
  // 2. Template-relative (dirname of the template + the ref).
  const slash = templatePath.lastIndexOf("/")
  const templateDir = slash >= 0 ? templatePath.slice(0, slash) : ""
  const templateRel = templateDir ? `${templateDir}/${stripped}` : stripped
  if (await fs.exists(templateRel)) return stripped
  throw new Error(
    `cv dataPath not found: "${dataPath}" — looked cwd-relative ` +
      `("${stripped}") and template-relative ("${templateRel}"). Pass a ` +
      `cwd-relative or template-relative path to the data JSON (a leading ` +
      `"/" does not escape cwd — OS-absolute paths outside cwd aren't supported).`
  )
}

/**
 * Key under `PluginContext.extra` the cv plugin reads its designkit
 * `fetchFontFaces` capability from — the exact API a caller (e.g. the
 * studio's `design-team` factory) injects to make `embed` mode fetch +
 * inline declared-only families instead of degrading to a `<link>`:
 *
 *   import { defaultGoogleFontsFetcher } from "@canvakit/designkit"
 *   import { FETCH_FONT_FACES_EXTRA_KEY } from "@canvakit/plugin-cv"
 *
 *   const ctx: PluginContext = {
 *     cwd,
 *     extra: { [FETCH_FONT_FACES_EXTRA_KEY]: defaultGoogleFontsFetcher() },
 *   }
 *
 * Optional everywhere — an absent/unrecognised value means no fetcher, and
 * `designkitExtension` falls back to its default (pure, no-network)
 * `<link>`-degradation behaviour.
 */
export const FETCH_FONT_FACES_EXTRA_KEY = "cv.fetchFontFaces"

function isFetchFontFaces(value: unknown): value is FetchFontFaces {
  return typeof value === "function"
}

/** Narrow `ctx.extra[FETCH_FONT_FACES_EXTRA_KEY]` into a `FetchFontFaces`,
 *  or `undefined` when absent / not a function. */
function extractFontFetcher(ctx: PluginContext): FetchFontFaces | undefined {
  const raw = ctx.extra?.[FETCH_FONT_FACES_EXTRA_KEY]
  return isFetchFontFaces(raw) ? raw : undefined
}

/** The `cv` plugin's own input contract. Template + data + presentation. */
export const cvInputSchema = z.object({
  /** Path to the canvakit résumé template, relative to `ctx.cwd` (or absolute). */
  templatePath: z.string().min(1),
  /** Override the template's first `file` source path — swap data set / language. */
  dataPath: z.string().min(1).optional(),
  /** Designkit ref override (e.g. `dk:atelier`, or a local `DESIGN.md`). Honours the template's `design:` frontmatter when omitted. */
  design: z.string().min(1).optional(),
  /** Designkit font emission. Default `embed` (self-contained PDF). */
  fonts: z.enum(["link", "embed", "none"]).optional(),
  /** Photo variable (data-URI or URL). Empty / omitted ⇒ no-photo variant. */
  photo: z.string().optional(),
  /** Extra presentational `--var` overrides (e.g. a density flag). */
  variables: z.record(z.string(), z.unknown()).optional(),
})

export type CvInput = z.infer<typeof cvInputSchema>

/** Build the `exportCanvas` input shared by `render` and `preview`. */
export async function buildExportInput(
  input: CvInput,
  ctx: PluginContext
): Promise<ExportCanvasInput> {
  const cwd = ctx.cwd ?? process.cwd()
  const absTemplate = resolvePath(cwd, input.templatePath)
  const filesystem = createNodeFs(cwd)

  let template = await readText(filesystem, input.templatePath)

  // `--data`-equivalent: rewrite the first file source's `path:` in frontmatter.
  // Resolve the caller's override robustly (cwd/absolute/template-relative) and
  // throw loudly if it points nowhere — never silently render blank.
  if (input.dataPath) {
    const resolved = await resolveDataPath(
      filesystem,
      input.templatePath,
      input.dataPath
    )
    const pathRe = /(\n[ \t]*path:[ \t]*)(["']?)[^"'\n]+\2/
    if (pathRe.test(template)) {
      template = template.replace(pathRe, `$1"${resolved}"`)
    }
  }

  const variables: Record<string, unknown> = { ...(input.variables ?? {}) }
  if (input.photo !== undefined) variables.photo = input.photo

  // Designkit bridge: inject the resolved token `:root` (colours, background,
  // borders, fonts) so the template reskins wholesale; embed fonts by default.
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

// Single-pass A4 (the `--plain` path): skip the document cover/TOC assembly,
// keep the page geometry from frontmatter. A résumé is pure content.
const PLAIN: Pick<ExportOptions, "medium"> = { medium: "web" }

function outputFilename(templatePath: string): string {
  const base = basename(templatePath, extname(templatePath))
  return `${base.replace(/\.canvakit$/, "")}.pdf`
}

const refine: RefineCapability<CvInput> = {
  rubric: [
    {
      id: "one-page",
      criterion:
        "Fits on exactly one A4 page — no overflow to a second page, and no large empty tail on the single page.",
      weight: 3,
    },
    {
      id: "fills-page",
      criterion:
        "Content fills the page: the sidebar and the main column both reach close to the bottom margin without a big blank gap.",
      weight: 2,
    },
    {
      id: "legible",
      criterion:
        "Body text stays readable (roughly ≥ 7.8pt); nothing is clipped, truncated, or overlapping.",
      weight: 2,
    },
    {
      id: "theme-consistent",
      criterion:
        "Every colour, the background, borders and fonts come from the active designkit — no off-theme hardcoded colour leaking through.",
      weight: 1,
    },
  ],
  editableScope: {
    fields: ["design", "fonts", "photo", "variables"],
    notes:
      "Presentation only — the designkit ref, font mode, the photo, and presentational --var overrides (e.g. a density flag). NEVER the CV's data content (dataPath / the résumé prose): a person's history is fixed input, not something to invent while tuning layout.",
  },
  apply(input: CvInput, edit: Edit): CvInput {
    switch (edit.path) {
      case "design":
        return { ...input, design: z.string().min(1).parse(edit.value) }
      case "fonts":
        return {
          ...input,
          fonts: z.enum(["link", "embed", "none"]).parse(edit.value),
        }
      case "photo":
        return { ...input, photo: z.string().parse(edit.value) }
      default: {
        if (edit.path.startsWith("variables.")) {
          const key = edit.path.slice("variables.".length)
          if (key.length === 0) {
            throw new Error(
              `[plugin-cv] edit path "${edit.path}" has an empty variable key`
            )
          }
          return {
            ...input,
            variables: { ...(input.variables ?? {}), [key]: edit.value },
          }
        }
        throw new Error(
          `[plugin-cv] edit path "${edit.path}" is outside editableScope {design, fonts, photo, variables.*}`
        )
      }
    }
  },
}

/** The `cv` plugin instance. Register it into a registry via {@link register}. */
export const cvPlugin: CanvakitPlugin<CvInput> = {
  type: "cv",
  input: cvInputSchema,
  output: "pdf",
  async render(input: CvInput, ctx: PluginContext): Promise<Artifact> {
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
  async preview(input: CvInput, ctx: PluginContext): Promise<Buffer> {
    const res = await exportCanvas(await buildExportInput(input, ctx), {
      ...PLAIN,
      format: "png",
    })
    return Buffer.from(res.bytes)
  },
  refine,
}
