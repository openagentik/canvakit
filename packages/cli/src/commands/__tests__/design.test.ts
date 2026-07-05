/**
 * `canvakit design list` — asserts the printed output is grouped by scheme
 * and includes both the builtin `dk:` presets and workspace `_design/*.md`
 * kits. Uses an isolated `mkdtemp` scratch dir (same convention as
 * `showreel.renderer-flag.test.ts`) rather than the real repo tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { runDesignList } from "../design.js"

describe("canvakit design list", () => {
  let dir: string
  let logs: string[]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "design-list-cli-test-"))
    mkdirSync(join(dir, "_design"), { recursive: true })
    writeFileSync(join(dir, "_design", "a.md"), "---\nname: Kit A\ncolors:\n  accent: '#111'\n---\n")
    writeFileSync(join(dir, "_design", "b.md"), "---\nname: Kit B\ncolors:\n  accent: '#222'\n---\n")
    logs = []
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "))
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })

  it("prints groups for both the builtin dk: presets and the workspace kit: files", async () => {
    const code = await runDesignList({ cwd: dir })
    expect(code).toBe(0)
    const output = logs.join("\n")
    expect(output).toContain("dk:")
    expect(output).toContain("dk:heritage")
    expect(output).toContain("kit:")
    expect(output).toContain("kit:a")
    expect(output).toContain("Kit A")
    expect(output).toContain("kit:b")
    expect(output).toContain("Kit B")
  })

  it("--json prints the raw entries as JSON", async () => {
    const code = await runDesignList({ cwd: dir, json: true })
    expect(code).toBe(0)
    const parsed: Array<{ ref: string; scheme: string; name?: string }> = JSON.parse(logs.join(""))
    expect(parsed.some(e => e.ref === "dk:heritage")).toBe(true)
    expect(parsed.some(e => e.ref === "kit:a" && e.name === "Kit A")).toBe(true)
  })

  it("prints nothing to be scared of when _design/ doesn't exist", async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), "design-list-cli-empty-"))
    try {
      const code = await runDesignList({ cwd: emptyDir })
      expect(code).toBe(0)
      const output = logs.join("\n")
      expect(output).toContain("dk:heritage")
      expect(output).not.toContain("kit:")
    } finally {
      rmSync(emptyDir, { recursive: true, force: true })
    }
  })
})
