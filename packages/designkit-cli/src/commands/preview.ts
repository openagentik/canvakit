/**
 * `designkit preview [path]` — open a local DESIGN.md in the browser
 * as a self-contained preview.
 *
 * Implementation: POST the file contents to the registry's
 * `/api/preview` endpoint (which runs `renderPreviewHtml` server-
 * side), write the response to a temp file, then open it.
 *
 * We delegate rendering to the server so the CLI doesn't have to
 * bundle @agstudio/design-kit + gray-matter (~500KB of transitive
 * deps). The user does need to be online — `--out <file>` lets them
 * stash the rendered HTML for offline use later.
 */

import { writeFileSync } from "node:fs"
import { resolve as resolvePath } from "node:path"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { exec, spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import chalk from "chalk"
import ora from "ora"
import { registryOrigin } from "../registry.js"

interface PreviewOptions {
  /** Override the output path. Default: temp file inside `os.tmpdir()`. */
  out?: string
  /** Skip opening the browser (useful for CI). */
  noOpen?: boolean
  cwd?: string
}

const FALLBACK_PATHS = ["DESIGN.md", ".designkit/DESIGN.md", "design/DESIGN.md"]

export async function previewCommand(
  rawPath: string | undefined,
  opts: PreviewOptions
): Promise<number> {
  const cwd = opts.cwd ?? process.cwd()
  const sourcePath = locateDesignFile(rawPath, cwd)
  if (!sourcePath) {
    console.error(
      chalk.red("✗"),
      "Couldn't find a DESIGN.md. Pass an explicit path or run from a folder " +
        "containing one."
    )
    return 1
  }

  let rawSource: string
  try {
    rawSource = readFileSync(sourcePath, "utf-8")
  } catch (err) {
    console.error(
      chalk.red("✗"),
      `Couldn't read ${sourcePath}: ${err instanceof Error ? err.message : err}`
    )
    return 1
  }

  const spinner = ora(
    `Rendering ${chalk.cyan(sourcePath)} via ${chalk.dim(registryOrigin())}…`
  ).start()
  const url = `${registryOrigin().replace(/\/+$/, "")}/api/preview`

  let res: Response
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "designkit-cli/0.2.0",
      },
      body: JSON.stringify({ rawSource }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (err) {
    spinner.fail(
      `Couldn't reach ${url}: ${err instanceof Error ? err.message : err}`
    )
    return 1
  }

  if (!res.ok) {
    let body = ""
    try {
      const json = (await res.json()) as { error?: string; details?: string }
      body = [json.error, json.details].filter(Boolean).join(" — ")
    } catch {
      try {
        body = (await res.text()).slice(0, 400)
      } catch {
        // ignore
      }
    }
    spinner.fail(
      `Preview failed (HTTP ${res.status})${body ? ` — ${body}` : ""}`
    )
    return 1
  }

  const html = await res.text()
  const outPath = opts.out
    ? resolvePath(cwd, opts.out)
    : join(tmpdir(), `designkit-preview-${Date.now()}.html`)

  try {
    writeFileSync(outPath, html, "utf-8")
  } catch (err) {
    spinner.fail(
      `Couldn't write preview to ${outPath}: ${err instanceof Error ? err.message : err}`
    )
    return 1
  }
  spinner.succeed(`Preview saved to ${chalk.cyan(outPath)}`)

  if (!opts.noOpen) {
    openInBrowser(outPath).catch(err => {
      console.log(
        chalk.dim("›"),
        `Couldn't open the browser automatically (${err instanceof Error ? err.message : err}).`
      )
      console.log(
        chalk.dim("  Open manually: ") + chalk.cyan(`file://${outPath}`)
      )
    })
  }
  return 0
}

function locateDesignFile(
  rawPath: string | undefined,
  cwd: string
): string | null {
  if (rawPath) {
    const abs = resolvePath(cwd, rawPath)
    return existsSync(abs) ? abs : null
  }
  for (const candidate of FALLBACK_PATHS) {
    const abs = resolvePath(cwd, candidate)
    if (existsSync(abs)) return abs
  }
  return null
}

function openInBrowser(path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const platform = process.platform
    let cmd: string
    let args: string[]
    if (platform === "darwin") {
      cmd = "open"
      args = [path]
    } else if (platform === "win32") {
      cmd = "cmd"
      args = ["/c", "start", "", path]
    } else {
      cmd = "xdg-open"
      args = [path]
    }
    try {
      const child = spawn(cmd, args, {
        stdio: "ignore",
        detached: true,
      })
      child.on("error", reject)
      child.unref()
      resolve()
    } catch {
      exec(`${cmd} "${path.replace(/"/g, '\\"')}"`, e => {
        if (e) reject(e)
        else resolve()
      })
    }
  })
}
