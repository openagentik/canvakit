/**
 * `designkit publish [path]` — publishes a local DESIGN.md to the
 * registry under the logged-in user's namespace.
 *
 * Default path:  ./DESIGN.md (then .designkit/DESIGN.md, design/DESIGN.md)
 *
 *   - Slug is auto-derived from the kit's `name:` frontmatter, or
 *     overridable via `--as <slug>`.
 *   - Visibility defaults to `unlisted` so a published kit is reachable
 *     by direct URL but not listed publicly until the user flips the
 *     visibility from /account or with `--public`.
 *   - Updates are detected server-side by `(userId, slug)` — re-running
 *     `publish` on an existing slug appends a new version.
 */

import { existsSync, readFileSync } from "node:fs"
import { resolve as resolvePath } from "node:path"
import chalk from "chalk"
import ora from "ora"
import { readAuth } from "../auth-store.js"
import { authHeaders, registryOrigin } from "../registry.js"

interface PublishOptions {
  /** Override slug (defaults to derived from `name:` frontmatter). */
  as?: string
  /** Force public visibility. Default: unlisted. */
  public?: boolean
  /** Force private. */
  private?: boolean
  /** Optional changelog note for this version. */
  note?: string
  cwd?: string
}

const FALLBACK_PATHS = ["DESIGN.md", ".designkit/DESIGN.md", "design/DESIGN.md"]

export async function publishCommand(
  rawPath: string | undefined,
  opts: PublishOptions
): Promise<number> {
  const auth = readAuth()
  if (!auth) {
    console.error(
      chalk.red("✗"),
      "You're not signed in. Run " + chalk.cyan("designkit login") + " first."
    )
    return 1
  }

  if (opts.public && opts.private) {
    console.error(chalk.red("✗"), "Pass --public OR --private, not both.")
    return 1
  }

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

  if (rawSource.trim().length < 10) {
    console.error(chalk.red("✗"), `${sourcePath} looks empty.`)
    return 1
  }

  const slug = opts.as
    ? sanitiseSlug(opts.as)
    : sanitiseSlug(extractName(rawSource) ?? "")
  if (!slug) {
    console.error(
      chalk.red("✗"),
      "Couldn't derive a slug from the kit name. Pass " +
        chalk.cyan("--as <slug>") +
        " explicitly."
    )
    return 1
  }

  const visibility = opts.public
    ? "public"
    : opts.private
      ? "private"
      : "unlisted"

  const spinner = ora(
    `Publishing ${chalk.cyan(slug)} to ${chalk.dim(registryOrigin())} (${visibility})…`
  ).start()

  const url = `${registryOrigin().replace(/\/+$/, "")}/designkit/api/v1/kits`
  let res: Response
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({
        slug,
        rawSource,
        visibility,
        ...(opts.note ? { note: opts.note } : {}),
      }),
      signal: AbortSignal.timeout(30_000),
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
      body = (await res.text()).slice(0, 400)
    } catch {
      // ignore
    }
    if (res.status === 401 || res.status === 403) {
      spinner.fail(
        `Auth rejected (HTTP ${res.status}). Your saved key may have been revoked — try ` +
          chalk.cyan("designkit login") +
          " again."
      )
    } else {
      spinner.fail(
        `Publish failed (HTTP ${res.status})${body ? ` — ${body}` : ""}`
      )
    }
    return 1
  }

  let data: {
    kit?: { slug: string; visibility: string; latestVersion: number }
  }
  try {
    data = (await res.json()) as typeof data
  } catch {
    spinner.fail("Server returned a non-JSON response.")
    return 1
  }
  const kit = data.kit
  if (!kit) {
    spinner.fail("Server response is missing the kit payload.")
    return 1
  }

  spinner.succeed(
    `Published ${chalk.bold(kit.slug)} v${kit.latestVersion} (${kit.visibility}).`
  )

  const username = auth.username
  if (username) {
    if (kit.visibility === "private") {
      console.log(
        chalk.dim("  ›") +
          " Private — only you can fetch it. Re-publish with --public to share."
      )
    } else {
      const installCmd = `npx designkit-cli add user/${username}/${kit.slug}`
      console.log(chalk.dim("  install with:"))
      console.log("    " + chalk.cyan(installCmd))
    }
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

function extractName(raw: string): string | undefined {
  // Cheap frontmatter probe — parse the `name:` line without pulling
  // a YAML library. We're lenient because the server re-validates the
  // full source. Falls back to the first H1 if no frontmatter name.
  const fmMatch = raw.match(/^---\s*[\r\n]+([\s\S]*?)[\r\n]+---/)
  if (fmMatch?.[1]) {
    const nameMatch = fmMatch[1].match(/^name\s*:\s*['"]?(.+?)['"]?\s*$/m)
    if (nameMatch?.[1]) return nameMatch[1]
  }
  const h1Match = raw.match(/^#\s+(.+)$/m)
  return h1Match?.[1]
}

function sanitiseSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/['"`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}
