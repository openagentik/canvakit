#!/usr/bin/env node
/**
 * Copy `packages/canvakit/core/CANVAKIT.md` into `apps/canvakit/web/public/`
 * so the web app can read the spec at a deterministic path in both
 * dev (next dev) and prod (next start / standalone) — without wrestling
 * with Turbopack's virtual [project] paths or node_modules resolution.
 *
 * The destination file is generated and git-ignored; this script is
 * invoked via `predev` / `prebuild` / `prestart` in package.json.
 */

import { mkdir, copyFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const appRoot = resolve(here, "..")
const src = resolve(appRoot, "../../../packages/canvakit/core/CANVAKIT.md")
const destDir = join(appRoot, "public")
const dest = join(destDir, "CANVAKIT.md")

await mkdir(destDir, { recursive: true })
await copyFile(src, dest)
console.log(`sync-spec: copied ${src} → ${dest}`)
