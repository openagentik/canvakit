/**
 * @canvakit/showreel-agentic — scene-kit location.
 *
 * The scene-agent's `cwd` is a scratch workdir, not this repo, so the kit
 * (`SKILL.md` + `capture.mjs` + `encode.md`) must be pointed at by ABSOLUTE
 * path rather than left to skill auto-discovery. `scene-kit/` sits at the
 * package root, a sibling of both `src/` and `dist/` — so resolving `../
 * scene-kit` from this module's own location works whether it's imported
 * from source (vitest running `src/scene-kit.ts` directly) or from the
 * tsup-bundled `dist/index.mjs`.
 */

import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

/** Absolute path to this package's `scene-kit/` directory. */
export function resolveSceneKitDir(): string {
  const moduleDir = dirname(fileURLToPath(import.meta.url))
  return join(moduleDir, "..", "scene-kit")
}
