#!/usr/bin/env node
/**
 * `canvakit-tool` CLI — the cli-driver entry point for the tools in this
 * package. Currently one subcommand:
 *
 *   illustration --template <p> [--out <p>] [--kit <kitFile>] [--design <ref>]
 *                [--var k=v]... [--scale n]
 *
 * Parses with `node:util` `parseArgs` (no new dependency), calls
 * `renderIllustration`, and prints the result as ONE line of JSON on stdout —
 * the driver contract a `kind: cli` DRIVER.md expects (`outputFormat: json`).
 */
import { parseArgs } from "node:util"

import { renderIllustration } from "./index.js"

function usage(): string {
  return (
    "usage: canvakit-tool illustration --template <path> [--out <path>] " +
    "[--kit <kitFile>] [--design <ref>] [--var k=v]... [--scale n]"
  )
}

function parseVars(pairs: string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const pair of pairs ?? []) {
    const eq = pair.indexOf("=")
    if (eq < 0) {
      throw new Error(`--var expects k=v, got "${pair}"`)
    }
    out[pair.slice(0, eq)] = pair.slice(eq + 1)
  }
  return out
}

/** Mirrors `render_illustration`'s zod bound (1..4) — the CLI calls the plain
 *  `renderIllustration` primitive directly, bypassing that schema, so an
 *  invalid `--scale` must be rejected here instead of reaching Chrome as NaN. */
function parseScale(raw: string): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 1 || n > 4) {
    throw new Error(`--scale expects a number between 1 and 4, got "${raw}"`)
  }
  return n
}

async function runIllustration(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      template: { type: "string" },
      out: { type: "string" },
      kit: { type: "string" },
      design: { type: "string" },
      var: { type: "string", multiple: true },
      scale: { type: "string" },
    },
    allowPositionals: false,
  })

  if (!values.template) {
    throw new Error("--template is required")
  }

  const result = await renderIllustration({
    template: values.template,
    out: values.out,
    kitFile: values.kit,
    design: values.design,
    variables: parseVars(values.var),
    scale: values.scale !== undefined ? parseScale(values.scale) : undefined,
    cwd: process.cwd(),
  })

  process.stdout.write(`${JSON.stringify(result)}\n`)
}

async function main(): Promise<void> {
  const [subcommand, ...rest] = process.argv.slice(2)

  if (subcommand !== "illustration") {
    process.stderr.write(`${usage()}\n`)
    process.exit(2)
  }

  try {
    await runIllustration(rest)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    process.stdout.write(`${JSON.stringify({ error: message })}\n`)
    process.exit(1)
  }
}

await main()
