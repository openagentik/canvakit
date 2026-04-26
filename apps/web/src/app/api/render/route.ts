/**
 * POST /api/render
 *
 * Body: {
 *   template: string,
 *   context?: Record<string, unknown>,
 *   variables?: Record<string, unknown>,
 *   design?: string,    // designkit preset id ("heritage" | "modern-minimal" | …)
 * }
 *
 * Runs the canvakit pipeline server-side against an in-memory
 * filesystem + tool fixtures from `context` (each top-level key maps
 * to a flat-id tool resolver returning that value). When `design` is
 * set, seeds the in-memory fs with the chosen preset's `DESIGN.md` +
 * wires the `@canvakit/designkit` extension so `$design` +
 * `:root` CSS vars flow into the render.
 *
 * Tool resolvers live on a **per-request** `ToolRegistry` so concurrent
 * `/api/render` calls can't clobber each other's `context` fixtures.
 * The module-level default registry is intentionally untouched here.
 */

import { NextResponse, type NextRequest } from "next/server"
import {
  createToolRegistry,
  render,
  type FilesystemEntry,
  type FilesystemLike,
} from "@canvakit/core"
import { designkitExtension } from "@canvakit/designkit"
import { getBuiltinPreset } from "@agstudio/design-kit/presets"

/**
 * Hard ceiling on the JSON body. The payload mixes a template, a
 * `files` map, and a `context` object — without this cap a single
 * request could pin many MB resident before parse, which on a
 * Cloud Run instance with min_instances=0 maps to an outsized cold-
 * start memory hit. 1 MiB is well above the playground's typical
 * (template ≈ a few KB; gallery `files` ≈ a few dozen KB).
 */
const MAX_BODY_BYTES = 1_048_576

export async function POST(req: NextRequest) {
  // Reject before parsing when the client advertises an oversized
  // body. Clients that lie about Content-Length are still bounded by
  // Next.js's own request limits — this is defence-in-depth, not the
  // only line.
  const declared = Number(req.headers.get("content-length") ?? "0")
  if (declared > MAX_BODY_BYTES) {
    return NextResponse.json(
      {
        error: `Request body exceeds ${MAX_BODY_BYTES} bytes (declared ${declared}).`,
      },
      { status: 413 }
    )
  }

  let payload: {
    template?: string
    context?: Record<string, unknown>
    variables?: Record<string, unknown>
    design?: string
    /**
     * Additional filesystem contents seeded into the in-memory FS —
     * used by the playground to ship every gallery template (so
     * `imports` in composed templates resolve) plus demo data files
     * referenced by `kind: file` / `kind: query` sources.
     */
    files?: Record<string, string>
  }
  try {
    payload = await req.json()
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 })
  }
  if (typeof payload.template !== "string") {
    return NextResponse.json(
      { error: "missing `template` (string)" },
      { status: 400 }
    )
  }

  // Build an in-memory filesystem. Seeded with:
  //   - the chosen designkit preset's `DESIGN.md` (if any)
  //   - every gallery template path supplied by the server so imports
  //     + file/query sources resolve against real content
  const files: Record<string, string> = {}
  if (payload.design) {
    const preset = getBuiltinPreset(payload.design)
    if (preset) files["DESIGN.md"] = preset.source
  }
  if (payload.files && typeof payload.files === "object") {
    for (const [p, content] of Object.entries(payload.files)) {
      if (typeof content === "string") {
        files[p.replace(/^\/+/, "")] = content
      }
    }
  }

  const filesystem: FilesystemLike = {
    async readFile(p) {
      const key = p.replace(/^\/+/, "")
      if (key in files) return files[key]!
      throw new Error(`playground filesystem: ${key} not seeded.`)
    },
    async writeFile() {
      /* no-op */
    },
    async exists(p) {
      return p.replace(/^\/+/, "") in files
    },
    async readdir(p): Promise<FilesystemEntry[]> {
      const root = p.replace(/^\/+/, "")
      const prefix = root === "" ? "" : `${root}/`
      return Object.keys(files)
        .filter(key => key.startsWith(prefix))
        .map(key => ({
          name: key.slice(prefix.length),
          type: "file" as const,
        }))
    },
  }

  // Per-request registry — isolates this call's `context` fixtures
  // from any concurrent /api/render call.
  const toolRegistry = createToolRegistry()
  if (payload.context && typeof payload.context === "object") {
    for (const [ref, value] of Object.entries(payload.context)) {
      toolRegistry.register(ref, async () => value)
    }
  }

  try {
    const result = await render({
      template: payload.template,
      filesystem,
      variables: payload.variables,
      toolRegistry,
      // Always wire the designkit extension — it resolves in this order:
      //   1. Workspace DESIGN.md (seeded above when the theme dropdown is set)
      //   2. Template frontmatter `design:` hint (dk:<id> or path)
      //   3. Otherwise no-op ($design = null, no CSS injected)
      // Cheap when nothing resolves; lets templates that declare their
      // preferred theme render themed even when the dropdown is "none".
      extensions: [designkitExtension()],
    })
    return NextResponse.json({
      body: result.body,
      statuses: result.statuses,
      meta: result.meta,
      warnings: result.warnings,
    })
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    )
  }
}
