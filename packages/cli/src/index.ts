/**
 * canvakit — CLI entry point.
 *
 * Phase 1 commands: render, validate, init.
 * Phase 2: add, list, login, publish.
 */

import { Command, Option } from "commander"
import { runDesignList } from "./commands/design.js"
import { runInit } from "./commands/init.js"
import { runRender } from "./commands/render.js"
import { runShowreel } from "./commands/showreel.js"
import type { ShowreelRenderer } from "./commands/showreel.js"
import { runValidate } from "./commands/validate.js"

const program = new Command()

program
  .name("canvakit")
  .description(
    "Canvakit — template + data-source binding standard. Render, validate, and scaffold canvakit templates."
  )
  .version("0.1.0")

program
  .command("render <template>")
  .description(
    "Render a canvakit template with local filesystem + optional tool fixtures from --context."
  )
  .option(
    "-v, --var <key=value>",
    "set a variable override (repeatable)",
    (v, acc: string[]) => [...acc, v],
    [] as string[]
  )
  .option(
    "-c, --context <file>",
    "JSON file of tool-ref → value fixtures used to satisfy kind: tool sources"
  )
  .option(
    "-o, --output <file>",
    "write rendered body to file (default: stdout)"
  )
  .action(
    async (
      template: string,
      opts: { var: string[]; context?: string; output?: string }
    ) => {
      const code = await runRender(template, {
        vars: opts.var,
        context: opts.context,
        output: opts.output,
      })
      process.exit(code)
    }
  )

program
  .command("validate <template>")
  .description(
    "Parse a canvakit template, report identity + source kinds, check file/query paths exist."
  )
  .action(async (template: string) => {
    const code = await runValidate(template)
    process.exit(code)
  })

program
  .command("init [name]")
  .description("Scaffold a starter canvakit template in the current directory.")
  .action(async (name?: string) => {
    const code = await runInit(name)
    process.exit(code)
  })

program
  .command("showreel <config>")
  .description(
    "Validate a showreel.config.json(c) and print the planned timeline; with --render, run the full pipeline."
  )
  .option(
    "--render",
    "run the full pipeline (Chrome capture/scenes, ElevenLabs audio, ffmpeg assembly) instead of just validating",
    false
  )
  .addOption(
    new Option(
      "--renderer <kind>",
      "scene VisualRenderer for --render: agentic (default — a real agentproto agent authors/screenshots/critiques/iterates each scene; needs the agentproto daemon) or html-still (cheap, baked templates, no daemon — the offline fallback)"
    )
      .choices(["html-still", "agentic"])
      .default("agentic")
  )
  .option(
    "--no-cache",
    "disable the content-addressed scene render cache (on by default — re-renders every scene even when nothing changed)"
  )
  .option(
    "--cache-dir <dir>",
    "override the scene render cache directory (default: .canvakit/scene-cache)"
  )
  .action(
    async (
      config: string,
      opts: {
        render: boolean
        renderer: ShowreelRenderer
        cache: boolean
        cacheDir?: string
      }
    ) => {
      const code = await runShowreel(config, {
        render: opts.render,
        renderer: opts.renderer,
        cache: opts.cache,
        cacheDir: opts.cacheDir,
      })
      process.exit(code)
    }
  )

const design = program
  .command("design")
  .description("Inspect design sources available via @canvakit/designkit's DesignSourceRegistry.")

design
  .command("list")
  .description(
    "List every design source discoverable across schemes that support it (built-in dk: presets + workspace kit:/_design/*.md files), grouped by scheme."
  )
  .option("--json", "print as JSON", false)
  .action(async (opts: { json: boolean }) => {
    const code = await runDesignList({ json: opts.json })
    process.exit(code)
  })

program.parseAsync(process.argv).catch(err => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
