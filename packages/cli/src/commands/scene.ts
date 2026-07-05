/**
 * `canvakit scene list | init | validate` — discover, scaffold, and validate
 * showreel scene canva via `@canvakit/showreel`'s `SceneTemplateRegistry`
 * (built-in `builtin:` canva shipped with showreel + workspace-authored
 * `ws:` canva). Mirrors `design.ts`'s idiom (chalk, `createLocalFs`, exit
 * codes, never throw unhandled).
 */

import { promises as nodeFs } from "node:fs"
import * as path from "node:path"
import chalk from "chalk"
import {
  builtinSceneSource,
  defaultSceneTemplateRegistry,
  resolveSceneTemplate,
} from "@canvakit/showreel"
import { createLocalFs } from "../local-fs.js"

export interface SceneListOptions {
  cwd?: string
  json?: boolean
}

export async function runSceneList(options: SceneListOptions = {}): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const fs = createLocalFs(cwd)
  const entries = await defaultSceneTemplateRegistry.list({ fs })

  if (options.json) {
    console.log(JSON.stringify(entries, null, 2))
    return 0
  }

  if (entries.length === 0) {
    console.log(chalk.yellow("no scene templates found"))
    return 0
  }

  let currentScheme: string | null = null
  for (const entry of entries) {
    if (entry.scheme !== currentScheme) {
      currentScheme = entry.scheme
      console.log(chalk.bold(`\n${currentScheme}:`))
    }
    console.log(`  ${chalk.cyan(entry.ref)}`)
  }
  console.log(chalk.green(`\nok — ${entries.length} scene template(s)`))
  return 0
}

export interface SceneInitOptions {
  cwd?: string
  dest?: string
  force?: boolean
}

/**
 * Resolve `destArg` against `cwd`, refusing anything that could escape the
 * workspace — same spirit as the `ws:` resolver's anti-traversal guard
 * (`registry.ts`): reject a literal `..` segment outright, and reject a
 * resolved path that lands outside `cwd` (e.g. an absolute path elsewhere).
 */
function resolveWorkspaceDest(cwd: string, destArg: string): string | null {
  const segments = destArg.split(/[\\/]+/).filter(segment => segment.length > 0)
  if (segments.includes("..")) return null
  const abs = path.resolve(cwd, destArg)
  const rel = path.relative(cwd, abs)
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null
  return abs
}

export async function runSceneInit(
  builtinId: string,
  options: SceneInitOptions = {}
): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const source = builtinSceneSource(builtinId)
  if (source === null) {
    const fs = createLocalFs(cwd)
    const entries = await defaultSceneTemplateRegistry.list({ fs })
    const builtins = entries.filter(entry => entry.scheme === "builtin").map(entry => entry.ref)
    console.error(
      chalk.red(
        `canvakit scene init: unknown builtin "${builtinId}" — available: ${builtins.join(", ")}.`
      )
    )
    return 1
  }

  const destArg = options.dest ?? path.join("_scenes", `${builtinId}.md`)
  const dest = resolveWorkspaceDest(cwd, destArg)
  if (dest === null) {
    console.error(
      chalk.red(`canvakit scene init: dest "${destArg}" escapes the workspace — refused.`)
    )
    return 1
  }

  const exists = await nodeFs
    .access(dest)
    .then(() => true)
    .catch(() => false)
  if (exists && !options.force) {
    console.error(
      chalk.red(`canvakit scene init: ${destArg} already exists — pass --force to overwrite.`)
    )
    return 1
  }

  await nodeFs.mkdir(path.dirname(dest), { recursive: true })
  await nodeFs.writeFile(dest, source)
  const relRef = path.relative(cwd, dest).split(path.sep).join("/")
  console.log(
    chalk.green(`wrote ${relRef} — edit it, then reference \`ws:${relRef}\` in your showreel timeline`)
  )
  return 0
}

export interface SceneValidateOptions {
  cwd?: string
}

export async function runSceneValidate(
  pathArg: string,
  options: SceneValidateOptions = {}
): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const fs = createLocalFs(cwd)
  const template = await resolveSceneTemplate(`ws:${pathArg}`, { fs })

  if (template === null) {
    console.error(
      chalk.red(
        `canvakit scene validate: ${pathArg} is not a valid workspace scene canva (see warnings above).`
      )
    )
    return 1
  }

  console.log(chalk.bold("id:"), template.id)
  console.log(
    chalk.bold("slots:"),
    template.slots.length === 0 ? "(none)" : template.slots.join(", ")
  )
  console.log(chalk.green(`ok — valid canva, ${template.slots.length} slot(s)`))
  return 0
}
