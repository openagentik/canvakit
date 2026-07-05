/**
 * `canvakit mcp` — serve canvakit as an MCP server over stdio.
 *
 * Exposes three tools so an agent host (Claude Desktop, Cursor, the agentproto
 * daemon, any MCP client) can render / export / validate canvakit templates
 * without shelling out:
 *
 *   - `render_template`   → resolve sources + render to HTML (returned inline)
 *   - `export_artifact`   → render + export to a file (pdf / png / html / …)
 *   - `validate_template` → parse frontmatter, report identity + source status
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
import { createLocalFs } from "../local-fs.js"

export interface McpOptions {
  root?: string
  cwd?: string
}

/** Load a template + return the pieces the render/export libs need. */
async function loadTemplate(
  root: string,
  templatePath: string,
  data?: string
) {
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
  const server = new McpServer({ name: "canvakit", version: "0.1.0" })
  const fsAdapter = createLocalFs(root)

  server.tool(
    "render_template",
    "Render a canvakit template to its output (HTML by default). Resolves file/query sources from disk and kind:tool sources from the optional `context` fixtures.",
    {
      template: z.string().describe("Template path (relative to the server root or absolute)."),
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
        .describe("Override the first file source's path (e.g. swap language/data set)."),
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
      template: z.string().describe("Template path (relative to the server root or absolute)."),
      output: z.string().describe("Output file path (relative to the server root or absolute)."),
      format: z
        .enum(["pdf", "png", "html", "html-zip", "text"])
        .optional()
        .describe("Artifact format. Defaults to the medium's default (pdf for document)."),
      plain: z
        .boolean()
        .optional()
        .describe("Skip the cover + TOC document assembly; keep A4 geometry."),
      variables: z.record(z.string(), z.unknown()).optional(),
      context: z.record(z.string(), z.unknown()).optional(),
      data: z
        .string()
        .optional()
        .describe("Override the first file source's path (e.g. swap language/data set)."),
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
      template: z.string().describe("Template path (relative to the server root or absolute)."),
      data: z.string().optional().describe("Override the first file source's path before validating."),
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
