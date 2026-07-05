import { describe, expect, it } from "vitest"
import type { FilesystemEntry, FilesystemLike } from "@canvakit/core"

import {
  createDefaultRegistry,
  DesignSourceRegistry,
  type DesignLister,
} from "./registry.js"

function memoryFs(files: Record<string, string>): FilesystemLike {
  const normalize = (p: string) => p.replace(/^\/+/, "")
  const has = (p: string) => Object.prototype.hasOwnProperty.call(files, normalize(p))
  return {
    async readFile(path) {
      const key = normalize(path)
      if (!has(path)) throw new Error(`ENOENT: ${key}`)
      return files[key]!
    },
    async exists(path) {
      return has(path)
    },
    async writeFile() {},
    async readdir(path): Promise<FilesystemEntry[]> {
      const root = normalize(path)
      const prefix = root === "" ? "" : `${root}/`
      return Object.keys(files)
        .filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"))
        .map(p => ({ name: p.slice(prefix.length), type: "file" as const }))
    },
  }
}

describe("DesignSourceRegistry.list", () => {
  it("returns the 10 builtin dk: presets plus workspace kit: files, sorted and de-duplicated", async () => {
    const registry = createDefaultRegistry()
    const fs = memoryFs({
      "_design/a.md": "---\nname: Kit A\ncolors:\n  accent: '#111'\n---\n",
      "_design/b.md": "---\nname: Kit B\ncolors:\n  accent: '#222'\n---\n",
    })

    const entries = await registry.list({ fs })

    const dkEntries = entries.filter(e => e.scheme === "dk")
    expect(dkEntries).toHaveLength(10)
    expect(dkEntries.map(e => e.ref)).toContain("dk:heritage")

    const kitEntries = entries.filter(e => e.scheme === "kit")
    expect(kitEntries.map(e => e.ref).sort()).toEqual(["kit:a", "kit:b"])
    expect(kitEntries.find(e => e.ref === "kit:a")?.name).toBe("Kit A")
    expect(kitEntries.find(e => e.ref === "kit:b")?.name).toBe("Kit B")

    // de-duplicated: "ws" and "kit" schemes share the same lister/output —
    // no duplicate kit:a / kit:b entries from both.
    const refs = entries.map(e => e.ref)
    expect(new Set(refs).size).toBe(refs.length)

    // sorted by (scheme, ref)
    const sorted = [...entries].sort((a, b) =>
      a.scheme === b.scheme ? a.ref.localeCompare(b.ref) : a.scheme.localeCompare(b.scheme)
    )
    expect(entries).toEqual(sorted)
  })

  it("falls back to the slug when a kit file has no frontmatter name", async () => {
    const registry = createDefaultRegistry()
    const fs = memoryFs({ "_design/no-name.md": "---\ncolors:\n  accent: '#111'\n---\n" })

    const entries = await registry.list({ fs })
    const entry = entries.find(e => e.ref === "kit:no-name")
    expect(entry?.name).toBe("no-name")
  })

  it("omits schemes with no list() from the aggregate, without throwing", async () => {
    const registry = new DesignSourceRegistry()
    registry.register({ scheme: "dk", resolve: async () => null })
    registry.register({
      scheme: "listable",
      resolve: async () => null,
      list: async () => [{ ref: "listable:one", scheme: "listable" }],
    })
    // "dk" here has no list — should simply be absent, not throw.

    const fs = memoryFs({})
    const entries = await registry.list({ fs })
    expect(entries).toEqual([{ ref: "listable:one", scheme: "listable" }])
  })

  it("never throws when _design/ doesn't exist", async () => {
    const registry = createDefaultRegistry()
    const fs = memoryFs({})
    const entries = await registry.list({ fs })
    expect(entries.filter(e => e.scheme === "kit")).toHaveLength(0)
    expect(entries.filter(e => e.scheme === "dk")).toHaveLength(10)
  })

  it("isolates a throwing lister: skips that scheme, keeps the rest (never-throw contract)", async () => {
    const registry = new DesignSourceRegistry()
    const throwingLister: DesignLister = async () => {
      throw new Error("boom")
    }
    registry.register({ scheme: "broken", resolve: async () => null, list: throwingLister })
    registry.register({
      scheme: "ok",
      resolve: async () => null,
      list: async () => [{ ref: "ok:one", scheme: "ok" }],
    })

    const fs = memoryFs({})
    const entries = await registry.list({ fs })
    // The throwing scheme is dropped; the healthy scheme still resolves.
    expect(entries).toEqual([{ ref: "ok:one", scheme: "ok" }])
  })
})
