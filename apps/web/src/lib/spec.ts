/**
 * Load the CANVAKIT.md spec file.
 *
 * The spec lives in `packages/canvakit/CANVAKIT.md`. A prebuild script
 * (`scripts/sync-spec.mjs`) copies it into `apps/canvakit/web/public/`
 * so we can read it at a deterministic path in both dev (next dev with
 * Turbopack) and prod (next start / standalone). Turbopack's
 * `[project]`-virtual paths in `require.resolve` + the external
 * package marker on `@canvakit/core` make runtime resolution
 * unreliable; the sync-copy sidesteps all of that.
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"

let cachedSpec: string | null = null

export async function loadSpec(): Promise<string> {
  if (cachedSpec !== null) return cachedSpec
  const p = path.join(process.cwd(), "public", "CANVAKIT.md")
  cachedSpec = await fs.readFile(p, "utf-8")
  return cachedSpec
}
