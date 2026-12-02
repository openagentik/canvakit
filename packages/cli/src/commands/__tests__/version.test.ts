import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

import { CANVAKIT_CLI_VERSION } from "../../version.js"

const src = join(dirname(fileURLToPath(import.meta.url)), "../..")
const pkg = JSON.parse(readFileSync(join(src, "../package.json"), "utf8")) as { version: string }

describe("reported version", () => {
  it("is the package version", () => {
    expect(CANVAKIT_CLI_VERSION).toBe(pkg.version)
  })

  it("is never a literal in the CLI entry or the MCP server", () => {
    for (const file of ["index.ts", "commands/mcp.ts"]) {
      const code = readFileSync(join(src, file), "utf8")
      expect(code, file).not.toMatch(/\.version\(\s*["']\d/)
      expect(code, file).not.toMatch(/version:\s*["']\d+\.\d+\.\d+["']/)
    }
  })
})
