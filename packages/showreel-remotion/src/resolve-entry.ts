import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

/**
 * Resolve this package's own minimal Remotion entry — `src/remotion/Root.tsx`,
 * registering only `ShowreelScene`. Kept separate from
 * `@agstudio/remotion-videos` so this bridge stays additive.
 *
 * Resolved from the package root (found by walking up from this module's own
 * file), not relative to the module, because after tsup the running module
 * lives under `dist/` while the entry stays TSX source under `src/` —
 * render-core's `bundle()` webpacks the `.tsx` graph directly, so `src/` is
 * shipped in the published package for this to hold post-publish too.
 */
export function resolveShowreelRemotionEntry(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url))
  while (!existsSync(path.join(dir, "package.json"))) {
    const parent = path.dirname(dir)
    if (parent === dir) {
      throw new Error(
        "resolveShowreelRemotionEntry: no package.json found above " +
          fileURLToPath(import.meta.url)
      )
    }
    dir = parent
  }
  const entry = path.join(dir, "src", "remotion", "Root.tsx")
  if (!existsSync(entry)) {
    throw new Error(
      `resolveShowreelRemotionEntry: Remotion entry not found at ${entry} — ` +
        'the package must ship its src/ directory (see package.json "files").'
    )
  }
  return entry
}
