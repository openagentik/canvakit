/**
 * Detect what kind of project the user is in and where to write the
 * downloaded kit so the right AI agent picks it up automatically.
 *
 * Detection is purely filesystem-based — `.claude/` for Claude Code,
 * `.cursor/` for Cursor, `.vscode/` as a softer hint. We never run
 * anything on the user's machine; if nothing matches we fall back to
 * `./design-kits/` and print the path so the user can wire it up
 * manually.
 */

import { existsSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"

export type TargetKind = "claude-code" | "cursor" | "generic"

export interface Target {
  kind: TargetKind
  /** Where the kit's `SKILL.md` (or equivalent) gets written. */
  skillPath: string
  /** Where the parsed `tokens.css` gets written. */
  cssPath: string
  /** Where the raw `DESIGN.md` gets written. */
  designPath: string
}

interface ResolveOptions {
  cwd: string
  /** User-supplied slug to use as the folder name (e.g. `heritage`). */
  slug: string
  /** Force a target kind regardless of detection (--target flag). */
  forceKind?: TargetKind
}

/**
 * Decide where to write files. Detection cascade:
 *   1. `--target` flag — explicit user choice always wins.
 *   2. `.claude/` directory exists → write to `.claude/skills/`.
 *   3. `.cursor/` directory exists → write to `.cursor/rules/`.
 *   4. Fallback → write to `./design-kits/<slug>/`.
 */
export function resolveTarget({
  cwd,
  slug,
  forceKind,
}: ResolveOptions): Target {
  const kind = forceKind ?? detectKind(cwd)
  switch (kind) {
    case "claude-code": {
      const base = join(cwd, ".claude", "skills", `design-kit-${slug}`)
      return {
        kind,
        skillPath: join(base, "SKILL.md"),
        cssPath: join(base, "tokens.css"),
        designPath: join(base, "DESIGN.md"),
      }
    }
    case "cursor": {
      const rulesDir = join(cwd, ".cursor", "rules")
      const assetsDir = join(cwd, ".cursor", "rules", `design-kit-${slug}`)
      return {
        kind,
        // Cursor reads single `.mdc` files at the rules root — keep
        // SKILL.md authoring style by writing the same content under a
        // `.mdc` extension Cursor will pick up.
        skillPath: join(rulesDir, `design-kit-${slug}.mdc`),
        cssPath: join(assetsDir, "tokens.css"),
        designPath: join(assetsDir, "DESIGN.md"),
      }
    }
    case "generic":
    default: {
      const base = join(cwd, "design-kits", slug)
      return {
        kind: "generic",
        skillPath: join(base, "SKILL.md"),
        cssPath: join(base, "tokens.css"),
        designPath: join(base, "DESIGN.md"),
      }
    }
  }
}

function detectKind(cwd: string): TargetKind {
  if (existsSync(join(cwd, ".claude"))) return "claude-code"
  if (existsSync(join(cwd, ".cursor"))) return "cursor"
  return "generic"
}

/** Idempotent — `mkdir -p` for the parent dir of every file we write. */
export function ensureParentDirs(target: Target): void {
  for (const path of [target.skillPath, target.cssPath, target.designPath]) {
    mkdirSync(dirname(path), { recursive: true })
  }
}
