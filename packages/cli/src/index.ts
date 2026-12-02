/**
 * canvakit — CLI entry point.
 *
 * Phase 1 commands: render, validate, init.
 * Phase 2: add, list, login, publish.
 */

import { Command, Option } from "commander"
import { runDesignList } from "./commands/design.js"
import { runExport } from "./commands/export.js"
import { runInstallMcp } from "./commands/install.js"
import { runInit } from "./commands/init.js"
import { runMcp } from "./commands/mcp.js"
import { runRender } from "./commands/render.js"
import {
  runSceneInit,
  runSceneList,
  runSceneValidate,
} from "./commands/scene.js"
import { runShowreel } from "./commands/showreel.js"
import type { ShowreelRenderer } from "./commands/showreel.js"
import { runValidate } from "./commands/validate.js"
import { CANVAKIT_CLI_VERSION } from "./version.js"

const program = new Command()

program
  .name("canvakit")
  .description(
    "Canvakit — template + data-source binding standard. Render, validate, and scaffold canvakit templates."
  )
  .version(CANVAKIT_CLI_VERSION)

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
  .command("export <template>")
  .description(
    "Render a canvakit template and write an artifact (pdf / png / html / html-zip / text)."
  )
  .option(
    "-o, --output <file>",
    "write the artifact to this file (required for pdf / png / html-zip)"
  )
  .option(
    "-f, --format <format>",
    "pdf | png | html | html-zip | text (default: inferred from --output, else pdf)"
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
    "--data <path>",
    "override the path of the template's first file source (e.g. swap data set / language)"
  )
  .option(
    "--plain",
    "skip the document cover + table-of-contents assembly; keep A4 geometry (single-pass PDF)"
  )
  .option(
    "--design <ref>",
    "force a designkit ref (e.g. dk:atelier | dk:heritage | dk:neon-grid), overriding the template's design: frontmatter"
  )
  .option(
    "--fonts <mode>",
    "designkit font emission: link | embed | none (default: embed — self-contained PDF)"
  )
  .option(
    "--photo <path>",
    "photo as a data-URI/URL, or a file path (absolute, cwd-relative, or template-relative) to embed as base64"
  )
  .option(
    "--scale <factor>",
    "print-time shrink-to-fit for pdf (0.1-2, default 1) — the only thing that actually reduces page count; CSS zoom/transform never reach Chrome's print-layout pass. Falls back to a numeric `density` --var/frontmatter value when omitted, so the existing refine-loop convention keeps working."
  )
  .action(
    async (
      template: string,
      opts: {
        var: string[]
        context?: string
        output?: string
        format?: string
        data?: string
        plain?: boolean
        design?: string
        fonts?: string
        photo?: string
        scale?: string
      }
    ) => {
      const code = await runExport(template, {
        vars: opts.var,
        context: opts.context,
        output: opts.output,
        format: opts.format,
        data: opts.data,
        plain: opts.plain,
        design: opts.design,
        fonts: opts.fonts,
        photo: opts.photo,
        scale: opts.scale,
      })
      process.exit(code)
    }
  )

program
  .command("mcp")
  .description(
    "Serve canvakit as an MCP server over stdio (tools: render_template, export_artifact, validate_template)."
  )
  .option(
    "--root <dir>",
    "base directory for templates + file sources (default: $CANVAKIT_MCP_ROOT or cwd)"
  )
  .action(async (opts: { root?: string }) => {
    const code = await runMcp({ root: opts.root })
    process.exit(code)
  })

program
  .command("validate <template>")
  .description(
    "Parse a canvakit template, report identity + source kinds, check file/query paths exist."
  )
  .action(async (template: string) => {
    const code = await runValidate(template)
    process.exit(code)
  })

const install = program
  .command("install")
  .description(
    "Register canvakit with a host (MCP server, …) instead of hand-editing config."
  )

install
  .command("mcp")
  .description(
    "Register the canvakit MCP server (render / export / validate / generate_document / refine_document) with Claude Code — or print the stanza for any MCP client. Prints by default; --run executes `claude mcp add`."
  )
  .option("--client <client>", "claude | json (default claude)")
  .option(
    "--root <dir>",
    "canvakit mcp root — templates + file-sources base dir (default cwd)"
  )
  .option("--name <name>", "MCP server name (default canvakit)")
  .option(
    "--scope <scope>",
    "claude config scope: local | project | user (default project)"
  )
  .option(
    "--run",
    "execute `claude mcp add` instead of only printing it",
    false
  )
  .action(
    async (opts: {
      client?: string
      root?: string
      name?: string
      scope?: string
      run?: boolean
    }) => {
      const code = await runInstallMcp({
        client: opts.client,
        root: opts.root,
        name: opts.name,
        scope: opts.scope,
        run: opts.run,
      })
      process.exit(code)
    }
  )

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
  .option(
    "--adapter <slug>",
    "agentic renderer: agent CLI adapter for the scene-authoring session (default: claude-code; e.g. claude-sdk to route a gateway model)"
  )
  .option(
    "--mode <id>",
    'agentic renderer: adapter mode — e.g. claude-sdk gateway presets "moonshot"/"openrouter" to drive Kimi/GLM/DeepSeek through an Anthropic-compatible gateway'
  )
  .option(
    "--model <id>",
    "agentic renderer: model id for the scene-authoring session (default: claude-sonnet-5; e.g. moonshotai/kimi-k2 with --adapter claude-sdk --mode openrouter)"
  )
  .option(
    "--effort <level>",
    "agentic renderer: reasoning effort for the scene-authoring session (default: high)"
  )
  .action(
    async (
      config: string,
      opts: {
        render: boolean
        renderer: ShowreelRenderer
        cache: boolean
        cacheDir?: string
        adapter?: string
        mode?: string
        model?: string
        effort?: string
      }
    ) => {
      const code = await runShowreel(config, {
        render: opts.render,
        renderer: opts.renderer,
        cache: opts.cache,
        cacheDir: opts.cacheDir,
        adapter: opts.adapter,
        mode: opts.mode,
        model: opts.model,
        effort: opts.effort,
      })
      process.exit(code)
    }
  )

const design = program
  .command("design")
  .description(
    "Inspect design sources available via @canvakit/designkit's DesignSourceRegistry."
  )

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

const scene = program
  .command("scene")
  .description(
    "Discover, scaffold, and validate showreel scene canva (builtin + ws:)."
  )

scene
  .command("list")
  .description(
    "List every scene template discoverable across schemes (built-in showreel canva + workspace ws:/_scenes/*.md files), grouped by scheme."
  )
  .option("--json", "print as JSON", false)
  .action(async (opts: { json: boolean }) => {
    const code = await runSceneList({ json: opts.json })
    process.exit(code)
  })

scene
  .command("init <builtin>")
  .description(
    "Scaffold a built-in scene canva into an editable workspace file (default: _scenes/<builtin>.md)."
  )
  .option(
    "--dest <path>",
    "workspace-relative destination path (default: _scenes/<builtin>.md)"
  )
  .option("--force", "overwrite the destination if it already exists", false)
  .action(async (builtin: string, opts: { dest?: string; force: boolean }) => {
    const code = await runSceneInit(builtin, {
      dest: opts.dest,
      force: opts.force,
    })
    process.exit(code)
  })

scene
  .command("validate <path>")
  .description(
    "Validate a workspace scene canva (ws:<path>): parse it and report its derived slots."
  )
  .action(async (path: string) => {
    const code = await runSceneValidate(path)
    process.exit(code)
  })

program.parseAsync(process.argv).catch(err => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
