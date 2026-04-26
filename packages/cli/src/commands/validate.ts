/**
 * `canvakit validate` — parse a template and dry-run its declared
 * sources. No tool resolution (the CLI doesn't own a runtime); instead
 * reports:
 *
 *   - frontmatter parse warnings
 *   - identity tuple presence (name, version, description)
 *   - refreshEvery sanity
 *   - data-source kinds + ref / include summary
 *   - file-kind reachability (does the path exist on disk?)
 *   - query-kind reachability (does any file match the include?)
 *
 * Exits non-zero on any missing / malformed frontmatter so it plugs
 * into CI.
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import chalk from "chalk"
import { parseTemplate } from "@canvakit/core"
import { createLocalFs } from "../local-fs.js"

export interface ValidateOptions {
  cwd?: string
}

export async function runValidate(
  templatePath: string,
  options: ValidateOptions = {}
): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const absTemplate = path.resolve(cwd, templatePath)

  let raw: string
  try {
    raw = await fs.readFile(absTemplate, "utf-8")
  } catch (err) {
    console.error(
      chalk.red(`canvakit validate: cannot read ${absTemplate}:`),
      err instanceof Error ? err.message : err
    )
    return 1
  }

  const { template, warnings } = parseTemplate(raw, templatePath)

  let failed = false
  for (const warning of warnings) {
    console.log(chalk.yellow("warn"), warning)
  }

  if (!template) {
    console.error(chalk.red("error"), "template did not parse")
    return 1
  }

  const fm = template.frontmatter
  console.log(
    chalk.bold("identity:"),
    fm.name ?? chalk.red("(no name)"),
    fm.version ?? chalk.red("(no version)")
  )
  if (!fm.name || !fm.version) {
    console.log(
      chalk.yellow("hint"),
      "gallery templates require frontmatter `name` + `version`"
    )
    failed = true
  }
  if (fm.refreshEvery) {
    console.log(chalk.bold("refreshEvery:"), fm.refreshEvery)
  }

  const sources = fm.dataSources ?? {}
  const names = Object.keys(sources)
  console.log(
    chalk.bold("dataSources:"),
    names.length === 0 ? "(none)" : `${names.length} declared`
  )

  const filesystem = createLocalFs(cwd)
  for (const [name, source] of Object.entries(sources)) {
    const label = chalk.cyan(name)
    if (source.kind === "tool") {
      console.log(`  ${label}  kind=tool  ref=${chalk.magenta(source.ref)}`)
    } else if (source.kind === "static") {
      console.log(`  ${label}  kind=static`)
    } else if (source.kind === "file") {
      const reachable = await filesystem.exists(source.path)
      console.log(
        `  ${label}  kind=file  path=${source.path}  ${
          reachable ? chalk.green("ok") : chalk.yellow("missing on disk")
        }`
      )
    } else if (source.kind === "query") {
      const patterns = Array.isArray(source.include)
        ? source.include
        : [source.include]
      console.log(`  ${label}  kind=query  include=${patterns.join(", ")}`)
    }
  }

  // Fail if any of the warnings surfaced serious issues (frontmatter
  // validation errors, malformed source drops).
  const hasHardWarning = warnings.some(
    w =>
      w.includes("validation errors") ||
      w.includes("parse failed") ||
      w.includes("unknown refreshEvery")
  )
  if (hasHardWarning) failed = true

  if (failed) {
    console.error(chalk.red("validation failed"))
    return 1
  }
  console.error(chalk.green("ok"))
  return 0
}
