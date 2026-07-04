/**
 * `canvakit showreel <config>` — validate a showreel.config.json(c) and
 * print the *planned* timeline.
 *
 * Scaffold phase: no rendering. This parses the config (JSONC comments
 * stripped), runs it through @canvakit/showreel's `validateConfig`, and
 * lists the ordered timeline so you can eyeball the montage + narration
 * anchoring before the pipeline is branched in. Exits non-zero on any
 * validation error so it plugs into CI.
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import chalk from "chalk"
import { validateConfig, ShowreelConfigError } from "@canvakit/showreel"

/**
 * Strip // line and /* *\/ block comments from JSONC, leaving strings
 * intact. Enough for hand-authored showreel configs.
 */
function stripJsonComments(raw: string): string {
  let out = ""
  let inString = false
  let inLine = false
  let inBlock = false
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    const next = raw[i + 1]
    if (inLine) {
      if (c === "\n") {
        inLine = false
        out += c
      }
      continue
    }
    if (inBlock) {
      if (c === "*" && next === "/") {
        inBlock = false
        i++
      }
      continue
    }
    if (inString) {
      out += c
      if (c === "\\") {
        out += next ?? ""
        i++
      } else if (c === '"') {
        inString = false
      }
      continue
    }
    if (c === '"') {
      inString = true
      out += c
      continue
    }
    if (c === "/" && next === "/") {
      inLine = true
      i++
      continue
    }
    if (c === "/" && next === "*") {
      inBlock = true
      i++
      continue
    }
    out += c
  }
  return out
}

export async function runShowreel(configPath: string): Promise<number> {
  const abs = path.resolve(process.cwd(), configPath)

  let raw: string
  try {
    raw = await fs.readFile(abs, "utf-8")
  } catch (err) {
    console.error(
      chalk.red(`canvakit showreel: cannot read ${abs}:`),
      err instanceof Error ? err.message : err
    )
    return 1
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(stripJsonComments(raw))
  } catch (err) {
    console.error(
      chalk.red("canvakit showreel: config is not valid JSON(C):"),
      err instanceof Error ? err.message : err
    )
    return 1
  }

  let config
  try {
    config = validateConfig(parsed)
  } catch (err) {
    if (err instanceof ShowreelConfigError) {
      console.error(chalk.red(err.message))
    } else {
      console.error(
        chalk.red("canvakit showreel: validation failed:"),
        err instanceof Error ? err.message : err
      )
    }
    return 1
  }

  console.log(chalk.bold("target:"), config.target.url)
  console.log(
    chalk.bold("brand:"),
    config.brand.preset ?? "(no preset)",
    Object.keys(config.brand.tokens).length
      ? `+ ${Object.keys(config.brand.tokens).length} token(s)`
      : ""
  )
  console.log(chalk.bold("timeline:"), `${config.timeline.length} item(s)`)

  for (const [i, item] of config.timeline.entries()) {
    const idx = chalk.dim(String(i).padStart(2, " "))
    const kind =
      item.kind === "scene" ? chalk.magenta("scene  ") : chalk.cyan("capture")
    const detail =
      item.kind === "scene"
        ? `template=${item.template}  ${item.duration}ms`
        : `${item.steps.length} step(s)  fps=${item.record.fps}`
    const narration = item.narration
      ? chalk.dim(`  ♪ "${item.narration}"`)
      : ""
    console.log(`  ${idx}  ${kind}  ${chalk.bold(item.id)}  ${detail}${narration}`)
  }

  console.log(
    chalk.bold("voice:"),
    `${config.voice.provider} (${config.voice.model})`
  )
  console.log(chalk.bold("music:"), `"${config.music.prompt}"  duck=${config.music.duckDb}dB`)
  console.log(
    chalk.bold("output:"),
    `${config.output.dir}/${config.output.video} + ${config.output.deck}  seed=${config.output.seed}`
  )

  console.log(
    chalk.green(
      `\nok — config valid, ${config.timeline.length} timeline item(s) planned`
    )
  )
  console.log(
    chalk.yellow("note"),
    "scaffold: rendering not wired yet (browser/scenes/audio/assemble are stubs)"
  )
  return 0
}
