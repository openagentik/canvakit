import { fileURLToPath } from "node:url"
import path from "node:path"

/**
 * Resolve this package's own minimal Remotion entry — `remotion/Root.tsx`,
 * registering only `ShowreelScene`. Kept separate from
 * `@agstudio/remotion-videos` so this bridge stays additive. Resolved
 * relative to this module's own file so it works regardless of the caller's
 * cwd (render-core's `bundle()` webpacks the `.tsx` source directly, the
 * same way it resolves `@agstudio/remotion-videos`'s Root.tsx).
 */
export function resolveShowreelRemotionEntry(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  return path.join(here, "remotion", "Root.tsx")
}
