/**
 * `canvakit scene list | init | validate` — asserts built-in canva are
 * discoverable, that `init` scaffolds a builtin into an editable `ws:`
 * workspace file (respecting `--force` + anti-traversal), and that
 * `validate` reports the derived slots for a scaffolded canva. Uses an
 * isolated `mkdtemp` scratch dir (same convention as `design.test.ts`).
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { builtinSceneSource } from "@canvakit/showreel"
import { runSceneInit, runSceneList, runSceneValidate } from "../scene.js"

describe("canvakit scene", () => {
  let dir: string
  let logs: string[]
  let errors: string[]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "scene-cli-test-"))
    logs = []
    errors = []
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "))
    })
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "))
    })
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })

  describe("list", () => {
    it("prints the built-in scene canva grouped by scheme", async () => {
      const code = await runSceneList({ cwd: dir })
      expect(code).toBe(0)
      const output = logs.join("\n")
      expect(output).toContain("builtin:")
      expect(output).toContain("builtin:stat")
      expect(output).toContain("builtin:hero")
    })

    it("--json prints the raw entries as JSON", async () => {
      const code = await runSceneList({ cwd: dir, json: true })
      expect(code).toBe(0)
      const parsed: Array<{ ref: string; scheme: string }> = JSON.parse(
        logs.join("")
      )
      expect(
        parsed.some(e => e.ref === "builtin:stat" && e.scheme === "builtin")
      ).toBe(true)
      expect(
        parsed.some(e => e.ref === "builtin:hero" && e.scheme === "builtin")
      ).toBe(true)
    })
  })

  describe("init", () => {
    it("scaffolds a builtin into _scenes/<builtin>.md", async () => {
      const code = await runSceneInit("stat", { cwd: dir })
      expect(code).toBe(0)
      const dest = join(dir, "_scenes", "stat.md")
      expect(existsSync(dest)).toBe(true)
      expect(readFileSync(dest, "utf-8")).toBe(builtinSceneSource("stat"))
    })

    it("refuses to overwrite an existing file without --force", async () => {
      const first = await runSceneInit("stat", { cwd: dir })
      expect(first).toBe(0)
      const dest = join(dir, "_scenes", "stat.md")
      const original = readFileSync(dest, "utf-8")

      const second = await runSceneInit("stat", { cwd: dir })
      expect(second).toBe(1)
      expect(readFileSync(dest, "utf-8")).toBe(original)
    })

    it("--force overwrites an existing file", async () => {
      const first = await runSceneInit("stat", { cwd: dir })
      expect(first).toBe(0)
      const dest = join(dir, "_scenes", "stat.md")

      const second = await runSceneInit("stat", { cwd: dir, force: true })
      expect(second).toBe(0)
      expect(readFileSync(dest, "utf-8")).toBe(builtinSceneSource("stat"))
    })

    it("fails on an unknown builtin", async () => {
      const code = await runSceneInit("not-a-real-builtin", { cwd: dir })
      expect(code).toBe(1)
      expect(errors.join("\n")).toContain("unknown builtin")
    })

    it("refuses a dest that escapes the workspace via ..", async () => {
      const code = await runSceneInit("stat", {
        cwd: dir,
        dest: "../escape.md",
      })
      expect(code).toBe(1)
      expect(existsSync(join(dir, "..", "escape.md"))).toBe(false)
    })
  })

  describe("validate", () => {
    it("validates a scaffolded canva and reports its slots", async () => {
      const init = await runSceneInit("stat", { cwd: dir })
      expect(init).toBe(0)

      const code = await runSceneValidate("_scenes/stat.md", { cwd: dir })
      expect(code).toBe(0)
      const output = logs.join("\n")
      expect(output).toContain("ws:_scenes/stat.md")
      expect(output).toContain("value")
      expect(output).toContain("label")
      expect(output).toContain("caption")
      expect(output).toContain("ok — valid canva, 3 slot(s)")
    })

    it("fails on a missing path", async () => {
      const code = await runSceneValidate("_scenes/does-not-exist.md", {
        cwd: dir,
      })
      expect(code).toBe(1)
    })

    it("fails on a path that escapes the workspace via ..", async () => {
      const code = await runSceneValidate("../escape.md", { cwd: dir })
      expect(code).toBe(1)
    })
  })
})
