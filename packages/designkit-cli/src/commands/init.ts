/**
 * `designkit init` — drop a starter `DESIGN.md` (or `designkit.yaml`)
 * in the current project so the user can edit + publish it later.
 *
 * Intentionally minimal: enough tokens to be useful, with comments
 * pointing at the schema docs. Refuses to overwrite an existing file
 * unless `--force` is passed.
 */

import { existsSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import chalk from "chalk"

interface InitOptions {
  cwd?: string
  force?: boolean
  /** Output filename (defaults to DESIGN.md). */
  out?: string
}

const STARTER_DESIGN = `---
# DESIGN.md — describe your brand so AI agents can match it.
# Schema: https://designkit.sh/docs
name: My Brand
description: One sentence describing the visual personality.

colors:
  background: "#FFFFFF"
  surface: "#F7F8FA"
  ink: "#0F172A"
  ink-muted: "#64748B"
  accent: "#2563EB"
  border: "#E2E8F0"

typography:
  body:
    family: "Inter, ui-sans-serif, system-ui, sans-serif"
    size: "16px"
    weight: 400
    lineHeight: 1.55
  h1:
    family: "Inter, ui-sans-serif, system-ui, sans-serif"
    size: "2.5rem"
    weight: 700
    lineHeight: 1.15

spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"

rounded:
  sm: "4px"
  md: "8px"
  lg: "12px"
---

## Atmosphere

(Optional prose: describe how the brand should feel in one short paragraph.)

## Notes for agents

- Use \`accent\` for primary CTAs only.
- Body copy stays at \`ink\` — \`ink-muted\` is for captions and metadata.
`

export function initCommand(opts: InitOptions): number {
  const cwd = opts.cwd ?? process.cwd()
  const filename = opts.out ?? "DESIGN.md"
  const path = join(cwd, filename)

  if (existsSync(path) && !opts.force) {
    console.error(
      chalk.red("✗"),
      `${chalk.cyan(basename(path))} already exists. Pass ${chalk.bold("--force")} to overwrite.`
    )
    return 1
  }

  try {
    writeFileSync(path, STARTER_DESIGN, "utf-8")
  } catch (err) {
    console.error(
      chalk.red("✗"),
      `Couldn't write ${path}: ${err instanceof Error ? err.message : err}`
    )
    return 1
  }

  console.log(chalk.green("✓") + ` Created ${chalk.cyan(basename(path))}`)
  console.log()
  console.log(chalk.dim("  next:"))
  console.log("    1. Edit the YAML frontmatter to match your brand.")
  console.log(
    "    2. Preview locally with " +
      chalk.green("npx designkit-cli preview") +
      chalk.dim("  (coming soon)")
  )
  console.log(
    "    3. Publish via " +
      chalk.green("npx designkit-cli publish") +
      chalk.dim("  (coming soon)")
  )
  return 0
}
