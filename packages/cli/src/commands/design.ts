/**
 * `canvakit design list` — enumerate every design source discoverable via
 * `@canvakit/designkit`'s `DesignSourceRegistry` (built-in `dk:` presets +
 * workspace-authored `kit:` files under `_design/`), grouped by scheme.
 * Re-exported from `@canvakit/showreel` (the CLI's existing dependency;
 * see `packages/showreel/src/brand/index.ts`) rather than a fresh direct
 * dependency on `@canvakit/designkit`.
 */

import chalk from "chalk"
import { defaultRegistry } from "@canvakit/showreel"
import { createLocalFs } from "../local-fs.js"

export interface DesignListOptions {
  cwd?: string
  json?: boolean
}

export async function runDesignList(options: DesignListOptions = {}): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const fs = createLocalFs(cwd)
  const entries = await defaultRegistry.list({ fs })

  if (options.json) {
    console.log(JSON.stringify(entries, null, 2))
    return 0
  }

  if (entries.length === 0) {
    console.log(chalk.yellow("no design sources found"))
    return 0
  }

  let currentScheme: string | null = null
  for (const entry of entries) {
    if (entry.scheme !== currentScheme) {
      currentScheme = entry.scheme
      console.log(chalk.bold(`\n${currentScheme}:`))
    }
    const label = entry.name && entry.name !== entry.ref ? `  ${chalk.dim(entry.name)}` : ""
    console.log(`  ${chalk.cyan(entry.ref)}${label}`)
  }
  console.log(chalk.green(`\nok — ${entries.length} design source(s)`))
  return 0
}
