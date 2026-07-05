/**
 * `canvakit install` — register canvakit with a host instead of hand-editing
 * config. Today: `install mcp` wires the canvakit MCP server (render / export /
 * validate / generate_document / refine_document) into Claude Code (or prints
 * the stanza for any MCP client), so a host agent can drive the plugin engine
 * without you editing `.mcp.json` by hand.
 *
 * Default is PRINT (no surprise config writes); `--run` executes `claude mcp
 * add` for you.
 */

import { spawn } from "node:child_process"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import chalk from "chalk"

export interface InstallMcpOptions {
  /** `claude` (register with Claude Code) or `json` (print an .mcp.json stanza). Default `claude`. */
  client?: string
  /** canvakit MCP root — the templates + file-sources base dir. Default cwd. */
  root?: string
  /** MCP server name. Default `canvakit`. */
  name?: string
  /** Claude config scope: `local` | `project` | `user`. Default `project`. */
  scope?: string
  /** Execute `claude mcp add` instead of only printing it. Default false. */
  run?: boolean
  cwd?: string
}

/** This file is bundled into the CLI's `dist/index.js` — its own URL IS the bin path. */
function canvakitCliPath(): string {
  return fileURLToPath(import.meta.url)
}

const CLIENTS: ReadonlySet<string> = new Set(["claude", "json"])
const SCOPES: ReadonlySet<string> = new Set(["local", "project", "user"])

export async function runInstallMcp(options: InstallMcpOptions): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const client = options.client ?? "claude"
  const scope = options.scope ?? "project"
  const name = options.name ?? "canvakit"
  const root = path.resolve(cwd, options.root ?? ".")
  const cli = canvakitCliPath()

  if (!CLIENTS.has(client)) {
    console.error(chalk.red(`canvakit install mcp: unknown --client "${client}" (expected: ${[...CLIENTS].join(" | ")})`))
    return 1
  }
  if (!SCOPES.has(scope)) {
    console.error(chalk.red(`canvakit install mcp: unknown --scope "${scope}" (expected: ${[...SCOPES].join(" | ")})`))
    return 1
  }

  const stanza = {
    mcpServers: {
      [name]: { type: "stdio", command: "node", args: [cli, "mcp", "--root", root] },
    },
  }

  if (client === "json") {
    // Machine-readable on stdout so `canvakit install mcp --client json` can be piped.
    console.log(JSON.stringify(stanza, null, 2))
    return 0
  }

  const claudeArgs = ["mcp", "add", name, "--scope", scope, "--", "node", cli, "mcp", "--root", root]
  const printable = `claude ${claudeArgs.map(a => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`

  if (!options.run) {
    console.error(chalk.cyan(`canvakit install mcp — register the "${name}" MCP server with Claude Code.`))
    console.error(chalk.dim("Run this yourself, or re-run with --run to execute it:\n"))
    console.log(printable)
    console.error(chalk.dim(`\nOther clients: paste this stanza (canvakit install mcp --client json):`))
    console.error(chalk.dim(JSON.stringify(stanza, null, 2)))
    return 0
  }

  return await new Promise<number>(resolve => {
    const child = spawn("claude", claudeArgs, { cwd, stdio: "inherit" })
    child.on("close", code => {
      if (code === 0) {
        console.error(chalk.green(`✓ registered "${name}" (scope: ${scope}, root: ${root})`))
      }
      resolve(code ?? 1)
    })
    child.on("error", err => {
      console.error(
        chalk.red(`canvakit install mcp: could not run \`claude\`: ${err instanceof Error ? err.message : String(err)}`)
      )
      console.error(chalk.dim("Is the Claude Code CLI on PATH? Paste this stanza into your .mcp.json instead:"))
      console.error(JSON.stringify(stanza, null, 2))
      resolve(1)
    })
  })
}
