#!/usr/bin/env node
/**
 * Regenerate `src/templates/builtin-scenes.generated.ts` from `scenes/*.md`.
 * Run via `pnpm gen:scenes` (also wired as `prebuild`). The generated file
 * is committed — this script is dev/build tooling, never loaded at runtime.
 */

import { writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { generateBuiltinScenesModule } from "./gen-builtin-scenes.lib.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const scenesDir = path.join(here, "..", "scenes")
const outFile = path.join(here, "..", "src", "templates", "builtin-scenes.generated.ts")

const moduleSource = generateBuiltinScenesModule(scenesDir)
writeFileSync(outFile, moduleSource, "utf8")
console.log(`[gen-builtin-scenes] wrote ${path.relative(process.cwd(), outFile)}`)
