/**
 * Locate + load a design for a canvakit render.
 *
 * Resolution priority (highest first):
 *
 *   1. `overrideDesign`         — runtime force from the caller
 *                                 (e.g. `renderCanvas({ designOverride: "dk:neon-grid" })`)
 *   2. `frontmatter.forceDesign` — template author force; bypasses workspace
 *   3. Workspace `_design/active.txt` → `_design/<slug>.md`
 *   4. Workspace root `DESIGN.md` (Stitch drop-in)
 *   5. `frontmatter.design`      — template author *fallback* hint
 *
 * Forces (1, 2) bypass workspace selection — the caller / author is
 * declaring "this canvas must render in <design X>". The fallback hint
 * (5) only kicks in when no workspace design is set, preserving the
 * original "operator intent overrides author preference" semantics.
 *
 * Each ref is resolved through `DesignSourceRegistry` — apps can
 * register custom schemes (`db:`, `npm:`, `https:`) without touching
 * this loader.
 *
 * Contract: **never throw**. A missing pointer, a missing design file,
 * an unresolvable hint, or a validation failure all resolve to `null` —
 * the canvakit render pipeline keeps working for workspaces that don't
 * use designkit. One `console.warn` per distinct failure so the issue
 * surfaces in logs without flooding them.
 */

import { type FilesystemLike } from "@canvakit/core"
import {
  type DesignArtifact,
  type DesignSourceRegistry,
  defaultRegistry,
} from "./registry.js"

const DESIGN_DIR = "_design"
const DESIGN_ACTIVE_FILE = `${DESIGN_DIR}/active.txt`
const DESIGN_ROOT_FILE = "DESIGN.md"

export interface LoadActiveDesignOptions {
  /**
   * Runtime force — highest priority. Bypasses workspace selection.
   * Accepts the same scheme refs as `forceDesign` / `design` (`dk:…`,
   * `ws:…`, `kit:…`, or a back-compat workspace path).
   */
  overrideDesign?: string
  /**
   * Template author force — second priority. Bypasses workspace
   * selection. Read from `frontmatter.forceDesign`.
   */
  forceDesign?: string
  /**
   * Template author fallback hint — lowest priority. Only used when
   * the workspace has no active design. Read from `frontmatter.design`.
   */
  hint?: string
  /** Custom registry; defaults to the singleton with built-in schemes. */
  registry?: DesignSourceRegistry
}

export async function loadActiveDesign(
  fs: FilesystemLike,
  options: LoadActiveDesignOptions = {}
): Promise<DesignArtifact | null> {
  const registry = options.registry ?? defaultRegistry
  const ctx = { fs }

  // 1. Runtime override (highest priority).
  if (options.overrideDesign) {
    const artifact = await registry.resolve(options.overrideDesign, ctx)
    if (artifact) return artifact
    console.warn(
      `⚠️ [canvakit-designkit] design "${options.overrideDesign}" did NOT resolve — render will be UNTHEMED unless a lower-priority design source resolves instead (check the ref / path). Falling through to lower-priority sources.`
    )
  }

  // 2. Template author force.
  if (options.forceDesign) {
    const artifact = await registry.resolve(options.forceDesign, ctx)
    if (artifact) return artifact
    console.warn(
      `⚠️ [canvakit-designkit] design "${options.forceDesign}" did NOT resolve — render will be UNTHEMED unless a lower-priority design source resolves instead (check the ref / path). Falling through to lower-priority sources.`
    )
  }

  // 3 + 4. Workspace-owned sources (operator intent).
  const fromWorkspace = await loadFromWorkspace(fs, registry)
  if (fromWorkspace) return fromWorkspace

  // 5. Template author fallback hint.
  if (options.hint) {
    const artifact = await registry.resolve(options.hint, ctx)
    if (artifact) return artifact
  }

  return null
}

async function loadFromWorkspace(
  fs: FilesystemLike,
  registry: DesignSourceRegistry
): Promise<DesignArtifact | null> {
  const ctx = { fs }
  try {
    // _design/active.txt → _design/<slug>.md
    if (await fs.exists(DESIGN_ACTIVE_FILE)) {
      const text = (await readTextSafe(fs, DESIGN_ACTIVE_FILE)) ?? ""
      const slug = text.trim()
      if (slug) {
        const artifact = await registry.resolve(`kit:${slug}`, ctx)
        if (artifact) return artifact
        console.warn(
          `[canvakit-designkit] Active design "${slug}" failed to resolve. Falling back to root DESIGN.md.`
        )
      }
    }

    // Root DESIGN.md (Stitch drop-in).
    if (await fs.exists(DESIGN_ROOT_FILE)) {
      return registry.resolve(`ws:${DESIGN_ROOT_FILE}`, ctx)
    }

    return null
  } catch (err) {
    console.warn(
      `[canvakit-designkit] Workspace design load failed: ${
        err instanceof Error ? err.message : String(err)
      }. Continuing without design tokens.`
    )
    return null
  }
}

async function readTextSafe(
  fs: FilesystemLike,
  path: string
): Promise<string | null> {
  try {
    const result = await fs.readFile(path)
    if (typeof result === "string") return result
    if (
      result &&
      typeof (result as { toString?: () => string }).toString === "function"
    ) {
      return (result as { toString: () => string }).toString()
    }
    return null
  } catch {
    return null
  }
}
