/**
 * `designkit list` — print every kit the registry knows about, grouped
 * by source. Read-only — useful as a discovery aid before `add`.
 */

import chalk from "chalk"
import ora from "ora"
import { registryOrigin } from "../registry.js"

interface ListEntry {
  source: "dk" | "getdesign" | "gh"
  id: string
  name: string
  description?: string | null
}

interface ListResponse {
  kits: ListEntry[]
}

export async function listCommand(): Promise<number> {
  const url = `${registryOrigin()}/api/install`
  const spinner = ora({
    text: `Loading kits from ${chalk.dim(url)}`,
    color: "cyan",
  }).start()

  let res: Response
  try {
    res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "designkit-cli/0.1.0",
      },
    })
  } catch (err) {
    spinner.fail(
      `Couldn't reach the registry: ${err instanceof Error ? err.message : err}`
    )
    return 1
  }

  if (!res.ok) {
    spinner.fail(`Registry returned HTTP ${res.status}`)
    return 1
  }

  const data = (await res.json()) as ListResponse
  spinner.succeed(`Loaded ${chalk.bold(data.kits.length)} kits`)

  const grouped = new Map<ListEntry["source"], ListEntry[]>()
  for (const kit of data.kits) {
    const bucket = grouped.get(kit.source) ?? []
    bucket.push(kit)
    grouped.set(kit.source, bucket)
  }

  for (const source of ["dk", "getdesign", "gh"] as const) {
    const kits = grouped.get(source)
    if (!kits || kits.length === 0) continue
    console.log()
    console.log(chalk.bold(sourceLabel(source)))
    for (const kit of kits) {
      const id = source === "dk" ? kit.id : `${source}/${kit.id}`
      const desc = kit.description?.split("\n")[0]?.trim() ?? ""
      console.log(
        "  " +
          chalk.cyan(id.padEnd(28)) +
          chalk.dim(desc.slice(0, 60) + (desc.length > 60 ? "…" : ""))
      )
    }
  }

  console.log()
  console.log(
    chalk.dim("Install one with: ") + chalk.green("npx designkit-cli add <id>")
  )
  return 0
}

function sourceLabel(source: ListEntry["source"]): string {
  switch (source) {
    case "dk":
      return "DK presets"
    case "getdesign":
      return "Curated community (getdesign.md)"
    case "gh":
      return "User-published (GitHub)"
  }
}
