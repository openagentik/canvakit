/**
 * `designkit add <kit>` — install a kit's DESIGN.md, SKILL.md, and
 * flattened CSS into the current project so the in-context AI agent
 * (Claude Code / Cursor / etc.) reads it as a brand reference.
 */

import { writeFileSync } from "node:fs"
import { relative } from "node:path"
import chalk from "chalk"
import ora from "ora"
import { fetchKit, parseKitId, registryOrigin } from "../registry.js"
import { ensureParentDirs, resolveTarget, type TargetKind } from "../target.js"

interface AddOptions {
  /** Override the auto-detected target — `claude-code` | `cursor` | `generic`. */
  target?: string
  /** Override slug used for the on-disk folder/file name. */
  as?: string
  cwd?: string
}

const ALLOWED_TARGETS = new Set<TargetKind>([
  "claude-code",
  "cursor",
  "generic",
])

export async function addCommand(
  rawId: string,
  opts: AddOptions
): Promise<number> {
  let ref
  try {
    ref = parseKitId(rawId)
  } catch (err) {
    console.error(chalk.red("✗"), err instanceof Error ? err.message : err)
    return 1
  }

  const cwd = opts.cwd ?? process.cwd()
  const forceKind = normaliseTarget(opts.target)
  if (opts.target && !forceKind) {
    console.error(
      chalk.red("✗"),
      `Unknown --target "${opts.target}". Use one of: claude-code, cursor, generic.`
    )
    return 1
  }

  const spinner = ora({
    text: `Fetching ${chalk.cyan(rawId)} from ${chalk.dim(registryOrigin())}`,
    color: "cyan",
  }).start()

  let payload
  try {
    payload = await fetchKit(ref)
  } catch (err) {
    spinner.fail(err instanceof Error ? err.message : String(err))
    return 1
  }

  const slug =
    (
      opts.as ??
      sanitiseSlug(payload.id) ??
      sanitiseSlug(payload.name) ??
      ref.id
    )
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "kit"

  const target = resolveTarget({ cwd, slug, forceKind })
  spinner.text = `Writing files to ${chalk.cyan(prettyPath(target.skillPath, cwd))}`

  try {
    ensureParentDirs(target)
    writeFileSync(target.designPath, payload.designMd, "utf-8")
    writeFileSync(target.skillPath, payload.skillMd, "utf-8")
    writeFileSync(target.cssPath, payload.tokensCss + "\n", "utf-8")
  } catch (err) {
    spinner.fail(
      `Couldn't write files: ${err instanceof Error ? err.message : err}`
    )
    return 1
  }

  spinner.succeed(
    `Installed ${chalk.bold(payload.name)} → ${chalk.cyan(target.kind)}`
  )

  console.log()
  console.log(chalk.dim("  files written:"))
  console.log("    " + chalk.cyan(prettyPath(target.designPath, cwd)))
  console.log("    " + chalk.cyan(prettyPath(target.skillPath, cwd)))
  console.log("    " + chalk.cyan(prettyPath(target.cssPath, cwd)))

  if (payload.fonts.length > 0) {
    console.log()
    console.log(
      chalk.dim("  google fonts referenced: ") +
        payload.fonts.map(f => chalk.yellow(f)).join(", ")
    )
  }

  console.log()
  printNextSteps(target.kind, slug)
  return 0
}

function normaliseTarget(input: string | undefined): TargetKind | undefined {
  if (!input) return undefined
  const lower = input.toLowerCase()
  return ALLOWED_TARGETS.has(lower as TargetKind)
    ? (lower as TargetKind)
    : undefined
}

function sanitiseSlug(input: string | null | undefined): string | undefined {
  if (!input) return undefined
  const cleaned = input.toLowerCase().replace(/\.md$/i, "").replace(/^.*\//, "")
  return cleaned || undefined
}

function prettyPath(path: string, cwd: string): string {
  const rel = relative(cwd, path)
  return rel.startsWith("..") ? path : rel
}

function printNextSteps(kind: TargetKind, slug: string): void {
  switch (kind) {
    case "claude-code":
      console.log(chalk.dim("  next:"))
      console.log("    Claude will discover the kit via `skill_search`.")
      console.log(
        "    Mention it in your prompts: " +
          chalk.green(`"use the design-kit-${slug} skill"`)
      )
      return
    case "cursor":
      console.log(chalk.dim("  next:"))
      console.log(
        "    Cursor auto-loads `.cursor/rules/*.mdc` for relevant files."
      )
      console.log(
        "    Adjust the rule's frontmatter if you want it scoped to specific globs."
      )
      return
    case "generic":
    default:
      console.log(chalk.dim("  next:"))
      console.log(
        "    No `.claude/` or `.cursor/` detected — files written under " +
          chalk.cyan(`./design-kits/${slug}/`)
      )
      console.log(
        "    Drop the SKILL.md or DESIGN.md path into your agent's context manually."
      )
  }
}
