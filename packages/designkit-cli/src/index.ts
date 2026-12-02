// designkit — CLI for designkit.sh
//
// Usage:
//   npx designkit-cli add heritage
//   npx designkit-cli add getdesign/airbnb
//   npx designkit-cli add owner/repo
//   npx designkit-cli list
//   npx designkit-cli init
//   npx designkit-cli login
//   npx designkit-cli logout
//   npx designkit-cli publish [path]
//   npx designkit-cli preview [path]
//
// Override the registry origin (e.g. for local dev against
// http://localhost:3170) via the DESIGNKIT_REGISTRY env var.

import { Command } from "commander"
import chalk from "chalk"
import { addCommand } from "./commands/add.js"
import { listCommand } from "./commands/list.js"
import { initCommand } from "./commands/init.js"
import { loginCommand } from "./commands/login.js"
import { logoutCommand } from "./commands/logout.js"
import { publishCommand } from "./commands/publish.js"
import { previewCommand } from "./commands/preview.js"
import { DESIGNKIT_CLI_VERSION } from "./version.js"

const program = new Command()

program
  .name("designkit")
  .description("Install design kits any AI agent can actually use.")
  .version(DESIGNKIT_CLI_VERSION)

program
  .command("add")
  .description("Install a kit into the current project")
  .argument(
    "<kit>",
    "Kit identifier — e.g. `heritage`, `getdesign/airbnb`, or `owner/repo`"
  )
  .option("--target <kind>", "Force target: claude-code | cursor | generic")
  .option("--as <slug>", "Override the on-disk folder/file slug")
  .action(async (kit: string, opts: { target?: string; as?: string }) => {
    process.exit(await addCommand(kit, opts))
  })

program
  .command("list")
  .description("Browse the registry")
  .action(async () => {
    process.exit(await listCommand())
  })

program
  .command("init")
  .description("Scaffold a starter DESIGN.md in the current directory")
  .option("--force", "Overwrite an existing DESIGN.md")
  .option("--out <filename>", "Output filename (defaults to DESIGN.md)")
  .action((opts: { force?: boolean; out?: string }) => {
    process.exit(initCommand(opts))
  })

program
  .command("login")
  .description("Sign in via your browser and store an API key locally")
  .option("--no-browser", "Print the auth URL instead of opening a browser")
  .option("--port <number>", "Force the local listener port (default: random)")
  .option(
    "--timeout <seconds>",
    "How long to wait for the browser callback (default: 300)"
  )
  .action(
    async (opts: { noBrowser?: boolean; port?: string; timeout?: string }) => {
      process.exit(await loginCommand(opts))
    }
  )

program
  .command("logout")
  .description("Forget the locally stored API key")
  .action(() => {
    process.exit(logoutCommand())
  })

program
  .command("publish")
  .description("Publish a DESIGN.md from the current repo to your account")
  .argument("[path]", "Path to DESIGN.md (defaults to ./DESIGN.md)")
  .option(
    "--as <slug>",
    "Override the kit slug (defaults to derived from name)"
  )
  .option("--public", "Publish as public (default: unlisted)")
  .option("--private", "Keep private — fetchable only by you")
  .option("--note <text>", "Optional changelog note for this version")
  .action(
    async (
      path: string | undefined,
      opts: {
        as?: string
        public?: boolean
        private?: boolean
        note?: string
      }
    ) => {
      process.exit(await publishCommand(path, opts))
    }
  )

program
  .command("preview")
  .description("Render a local DESIGN.md and open it in your browser")
  .argument("[path]", "Path to DESIGN.md (defaults to ./DESIGN.md)")
  .option("--out <file>", "Write the rendered HTML to this path")
  .option("--no-open", "Skip opening the browser")
  .action(
    async (
      path: string | undefined,
      opts: { out?: string; noOpen?: boolean }
    ) => {
      process.exit(await previewCommand(path, opts))
    }
  )

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(chalk.red("✗"), err instanceof Error ? err.message : err)
  process.exit(1)
})
