/**
 * `canvakit mcp` — serve canvakit as an MCP server over stdio.
 *
 * Exposes tools so an agent host (Claude Desktop, Cursor, the agentproto
 * daemon, any MCP client) can render / export / validate canvakit templates
 * and drive the @canvakit/agent plugin engine without shelling out:
 *
 *   - `render_template`   → resolve sources + render to HTML (returned inline)
 *   - `export_artifact`   → render + export to a file (pdf / png / html / …)
 *   - `validate_template` → parse frontmatter, report identity + source status
 *   - `generate_document` → run a @canvakit/agent plugin type (e.g. "cv") → file
 *   - `refine_document`   → the agentic render→critique→edit→re-render loop
 *
 * Templates and their `file` / `query` sources resolve against a base
 * directory: the `--root` flag, else `CANVAKIT_MCP_ROOT`, else the process cwd.
 * Register it as, e.g.: `{ "command": "canvakit", "args": ["mcp", "--root", "." ] }`.
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import { render, registerTool, _clearToolRegistry } from "@canvakit/core"
import { exportCanvas, type ExportFormat } from "@canvakit/export"
import { generate, refine, fitToPages } from "@canvakit/agent"
import { createVisionCritic } from "@canvakit/agent/critic-vision"
import { register as registerCvPlugin } from "@canvakit/plugin-cv"
import { register as registerSlidesPlugin } from "@canvakit/plugin-slides"
import { register as registerTemplateDocumentPlugin } from "@canvakit/plugin-template-document"
import { createLocalFs } from "../local-fs.js"
import { CANVAKIT_CLI_VERSION } from "../version.js"

export interface McpOptions {
  root?: string
  cwd?: string
}

/** Load a template + return the pieces the render/export libs need. */
async function loadTemplate(root: string, templatePath: string, data?: string) {
  const absTemplate = path.resolve(root, templatePath)
  let raw = await fs.readFile(absTemplate, "utf-8")
  if (data) {
    const pathRe = /(\n[ \t]*path:[ \t]*)(["']?)[^"'\n]+\2/
    if (pathRe.test(raw)) raw = raw.replace(pathRe, `$1"${data}"`)
  }
  return { raw, relTemplate: path.relative(root, absTemplate) }
}

/** Register `kind: tool` fixtures from a plain object (ref → value). */
function applyContext(context?: Record<string, unknown>): void {
  _clearToolRegistry()
  if (context) {
    for (const [ref, value] of Object.entries(context)) {
      registerTool(ref, async () => value)
    }
  }
}

function textResult(payload: unknown) {
  return {
    content: [
      { type: "text" as const, text: JSON.stringify(payload, null, 2) },
    ],
  }
}

export function createCanvakitMcpServer(root: string): McpServer {
  const server = new McpServer({ name: "canvakit", version: CANVAKIT_CLI_VERSION })
  const fsAdapter = createLocalFs(root)
  // Make the first-party plugin types (e.g. "cv", "slides", "template_document")
  // resolvable by generate_document / refine_document. New types register the
  // same way.
  registerCvPlugin()
  registerSlidesPlugin()
  registerTemplateDocumentPlugin()

  server.tool(
    "render_template",
    "Render a canvakit template to its output (HTML by default). Resolves file/query sources from disk and kind:tool sources from the optional `context` fixtures.",
    {
      template: z
        .string()
        .describe("Template path (relative to the server root or absolute)."),
      variables: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Overrides for the template's declared variables."),
      context: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Fixtures for kind:tool sources — ref → value."),
      data: z
        .string()
        .optional()
        .describe(
          "Override the first file source's path (e.g. swap language/data set)."
        ),
    },
    async ({ template, variables, context, data }) => {
      const { raw, relTemplate } = await loadTemplate(root, template, data)
      applyContext(context)
      const res = await render({
        template: raw,
        templatePath: relTemplate,
        filesystem: fsAdapter,
        variables: variables ?? {},
      })
      return {
        content: [{ type: "text" as const, text: res.body }],
      }
    }
  )

  server.tool(
    "export_artifact",
    "Render a canvakit template and write an artifact to a file: pdf | png | html | html-zip | text. `plain: true` skips the document cover + table-of-contents assembly (single-pass PDF, A4 geometry kept).",
    {
      template: z
        .string()
        .describe("Template path (relative to the server root or absolute)."),
      output: z
        .string()
        .describe(
          "Output file path (relative to the server root or absolute)."
        ),
      format: z
        .enum(["pdf", "png", "html", "html-zip", "text"])
        .optional()
        .describe(
          "Artifact format. Defaults to the medium's default (pdf for document)."
        ),
      plain: z
        .boolean()
        .optional()
        .describe("Skip the cover + TOC document assembly; keep A4 geometry."),
      variables: z.record(z.string(), z.unknown()).optional(),
      context: z.record(z.string(), z.unknown()).optional(),
      data: z
        .string()
        .optional()
        .describe(
          "Override the first file source's path (e.g. swap language/data set)."
        ),
    },
    async ({ template, output, format, plain, variables, context, data }) => {
      const { raw, relTemplate } = await loadTemplate(root, template, data)
      applyContext(context)
      const res = await exportCanvas(
        {
          template: raw,
          templatePath: relTemplate,
          filesystem: fsAdapter,
          variables: variables ?? {},
        },
        {
          ...(format ? { format: format as ExportFormat } : {}),
          ...(plain ? { medium: "web" as const } : {}),
        }
      )
      const outAbs = path.resolve(root, output)
      await fs.mkdir(path.dirname(outAbs), { recursive: true })
      await fs.writeFile(outAbs, res.bytes)
      return textResult({
        path: outAbs,
        format: res.format,
        bytes: res.bytes.length,
        warnings: res.warnings ?? [],
        statuses: res.statuses ?? {},
      })
    }
  )

  server.tool(
    "validate_template",
    "Parse a canvakit template and report its identity (name/version), declared sources, and each source's resolution status against disk.",
    {
      template: z
        .string()
        .describe("Template path (relative to the server root or absolute)."),
      data: z
        .string()
        .optional()
        .describe("Override the first file source's path before validating."),
    },
    async ({ template, data }) => {
      const { raw, relTemplate } = await loadTemplate(root, template, data)
      applyContext(undefined)
      const res = await render({
        template: raw,
        templatePath: relTemplate,
        filesystem: fsAdapter,
      })
      return textResult({
        identity: {
          name: res.frontmatter?.name,
          version: res.frontmatter?.version,
          medium: res.frontmatter?.medium ?? "web",
          design: res.frontmatter?.design,
        },
        statuses: res.statuses ?? {},
        warnings: res.warnings ?? [],
      })
    }
  )

  server.tool(
    "generate_document",
    'Generate a document via a @canvakit/agent plugin TYPE (e.g. "cv"), resolving it in the plugin registry, validating `input` against that plugin\'s own schema, rendering, and writing the artifact to `output`. `input` is the plugin\'s own I/O shape — for "cv": { templatePath, dataPath?, design?, fonts?, photo?, variables? } (paths resolve against the server root).',
    {
      type: z.string().describe('Plugin type key, e.g. "cv".'),
      input: z
        .record(z.string(), z.unknown())
        .describe(
          "The plugin's own input object (validated against its schema)."
        ),
      output: z
        .string()
        .describe(
          "Output file path (relative to the server root or absolute)."
        ),
    },
    async ({ type, input, output }) => {
      try {
        const artifact = await generate(type, input, { ctx: { cwd: root } })
        const outAbs = path.resolve(root, output)
        await fs.mkdir(path.dirname(outAbs), { recursive: true })
        await fs.writeFile(outAbs, artifact.bytes)
        return textResult({
          path: outAbs,
          type,
          format: artifact.format,
          filename: artifact.filename,
          bytes: artifact.bytes.length,
        })
      } catch (err) {
        return textResult({
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  )

  server.tool(
    "refine_document",
    "Improve a generated document. Two modes: `fitPages` (deterministic — render → count PDF pages → shrink the `density` zoom variable → re-render until it fits N pages; the reliable way to keep a one-pager on one page) and, without it, the agentic vision loop (render → preview → LLM critic vs the plugin's rubric → bounded edit → re-render; uses the real vision critic when ANTHROPIC_API_KEY is set, else the deterministic StubCritic). Writes the final artifact to `output` + returns the trace.",
    {
      type: z.string().describe('Plugin type key, e.g. "cv".'),
      input: z
        .record(z.string(), z.unknown())
        .describe("The plugin's own input object."),
      output: z.string().describe("Output file path for the final artifact."),
      fitPages: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          "Deterministically fit the PDF to at most this many pages by shrinking the `density` variable. E.g. 1 for a one-pager. Skips the vision loop."
        ),
      maxRounds: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Vision loop: hard cap on critique/edit rounds. Default 5."),
    },
    async ({ type, input, output, fitPages, maxRounds }) => {
      try {
        const outAbs = path.resolve(root, output)
        await fs.mkdir(path.dirname(outAbs), { recursive: true })

        if (fitPages) {
          const res = await fitToPages(type, input, {
            ctx: { cwd: root },
            maxPages: fitPages,
          })
          await fs.writeFile(outAbs, res.artifact.bytes)
          return textResult({
            path: outAbs,
            type,
            mode: "fit",
            format: res.artifact.format,
            bytes: res.artifact.bytes.length,
            pages: res.pages,
            density: res.density,
            fitted: res.fitted,
            rounds: res.rounds,
          })
        }

        // Vision loop: use the real critic when a key is available.
        const critic = process.env.ANTHROPIC_API_KEY
          ? createVisionCritic({})
          : undefined
        const res = await refine(type, input, {
          ctx: { cwd: root },
          ...(maxRounds ? { maxRounds } : {}),
          ...(critic ? { critic } : {}),
        })
        await fs.writeFile(outAbs, res.artifact.bytes)
        return textResult({
          path: outAbs,
          type,
          mode: critic ? "vision" : "stub",
          format: res.artifact.format,
          bytes: res.artifact.bytes.length,
          converged: res.converged,
          rounds: res.rounds,
        })
      } catch (err) {
        return textResult({
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  )

  return server
}

export async function runMcp(options: McpOptions): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const root = path.resolve(
    cwd,
    options.root ?? process.env.CANVAKIT_MCP_ROOT ?? "."
  )
  const server = createCanvakitMcpServer(root)
  const transport = new StdioServerTransport()
  await server.connect(transport)
  // Serve until the transport closes (host disconnects / process signal).
  return await new Promise<number>(resolve => {
    transport.onclose = () => resolve(0)
  })
}
