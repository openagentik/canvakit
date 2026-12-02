import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

import { DESIGNKIT_CLI_VERSION } from "../version.js"

const src = join(dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(readFileSync(join(src, "../package.json"), "utf8")) as { version: string }

describe("reported version", () => {
  it("is the package version", () => {
    expect(DESIGNKIT_CLI_VERSION).toBe(pkg.version)
  })

  it("is never a literal in the CLI entry or the registry User-Agent", () => {
    expect(readFileSync(join(src, "index.ts"), "utf8")).not.toMatch(/\.version\(\s*["']\d/)
    expect(readFileSync(join(src, "registry.ts"), "utf8")).not.toMatch(/designkit-cli\/\d/)
  })
})
