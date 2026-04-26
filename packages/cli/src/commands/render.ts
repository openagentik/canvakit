/**
 * `canvakit render` — one-shot render of a canvakit template.
 *
 * Reads the template off the local filesystem, resolves each
 * dataSource (tool / static / file / query) against either the local
 * disk (for file/query) or stub tool fixtures (for tool/static), and
 * writes the rendered output to stdout or `-o out.html`.
 *
 * The CLI doesn't ship tool resolvers of its own — templates that rely
 * on `kind: tool` sources can be exercised against a `--context data.json`
 * file that provides canned values for those refs, or pre-registered via
 * the workspace (see `docs/cli.md` once it lands).
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import chalk from "chalk"
import { registerTool, render, _clearToolRegistry } from "@canvakit/core"
import { createLocalFs } from "../local-fs.js"

export interface RenderOptions {
  vars: string[]
  context?: string
  output?: string
  cwd?: string
}

export async function runRender(
  templatePath: string,
  options: RenderOptions
): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const absTemplate = path.resolve(cwd, templatePath)

  let templateRaw: string
  try {
    templateRaw = await fs.readFile(absTemplate, "utf-8")
  } catch (err) {
    console.error(
      chalk.red(`canvakit render: cannot read template ${absTemplate}:`),
      err instanceof Error ? err.message : err
    )
    return 1
  }

  // `--var key=value` accumulates overrides. Values parsed as JSON when
  // possible (so `--var count=42` sends a number) — fall back to string.
  const variables: Record<string, unknown> = {}
  for (const pair of options.vars) {
    const eq = pair.indexOf("=")
    if (eq < 0) {
      console.error(
        chalk.yellow(`skipping malformed --var "${pair}" (expected key=value)`)
      )
      continue
    }
    const key = pair.slice(0, eq)
    const raw = pair.slice(eq + 1)
    variables[key] = parseMaybeJson(raw)
  }

  // `--context data.json` pre-populates `kind: tool` outputs: for every
  // top-level key in the JSON, register a flat tool resolver that
  // returns that value. Simple, deterministic, good enough for CI /
  // docs-driven rendering. Named-tool fixtures override the catch-all.
  _clearToolRegistry()
  if (options.context) {
    let ctxRaw: string
    try {
      ctxRaw = await fs.readFile(path.resolve(cwd, options.context), "utf-8")
    } catch (err) {
      console.error(
        chalk.red(`canvakit render: cannot read --context ${options.context}:`),
        err instanceof Error ? err.message : err
      )
      return 1
    }
    let context: unknown
    try {
      context = JSON.parse(ctxRaw)
    } catch (err) {
      console.error(
        chalk.red(`canvakit render: --context is not valid JSON:`),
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

  const filesystem = createLocalFs(cwd)
  const result = await render({
    template: templateRaw,
    templatePath: path.relative(cwd, absTemplate),
    filesystem,
    variables,
  })

  for (const warning of result.warnings) {
    console.error(chalk.yellow(`warning: ${warning}`))
  }

  for (const [name, status] of Object.entries(result.statuses)) {
    if (status.status === "ok") continue
    const color = status.status === "missing" ? chalk.yellow : chalk.red
    console.error(color(`  [${status.status}] ${name}: ${status.reason}`))
  }

  if (options.output) {
    const outPath = path.resolve(cwd, options.output)
    await fs.mkdir(path.dirname(outPath), { recursive: true })
    await fs.writeFile(outPath, result.body)
    console.error(chalk.green(`wrote ${outPath}`))
  } else {
    process.stdout.write(result.body)
    if (!result.body.endsWith("\n")) process.stdout.write("\n")
  }

  // Exit non-zero if any source errored — missing is a warning, error
  // is a hard fail for CI use.
  const hasError = Object.values(result.statuses).some(
    s => s.status === "error"
  )
  return hasError ? 2 : 0
}

function parseMaybeJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}
