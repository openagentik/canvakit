import { describe, expect, it, vi } from "vitest"

import type { FilesystemEntry, FilesystemLike } from "@canvakit/core"

import {
  createDefaultSceneTemplateRegistry,
  defaultSceneTemplateRegistry,
  resolveSceneTemplate,
  SceneTemplateRegistry,
} from "../registry.js"

/** Matches `@canvakit/designkit`'s own `memoryFs` test helper shape. */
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

const emptyFs = memoryFs({})

describe("resolveSceneTemplate", () => {
  it("resolves builtin:hero to a non-empty canva with the expected slots", async () => {
    const template = await resolveSceneTemplate("builtin:hero", { fs: emptyFs })
    expect(template).not.toBeNull()
    expect(template?.id).toBe("builtin:hero")
    expect(template?.source.length).toBeGreaterThan(0)
    expect(template?.slots).toEqual(["title", "subtitle"])
  })

  it("resolves builtin:hero-split (the ported name) to the same canva as builtin:hero", async () => {
    const alias = await resolveSceneTemplate("builtin:hero", { fs: emptyFs })
    const canonical = await resolveSceneTemplate("builtin:hero-split", { fs: emptyFs })
    expect(canonical?.source).toBe(alias?.source)
    expect(canonical?.slots).toEqual(alias?.slots)
  })

  it("resolves builtin:cta-card / builtin:cta with the cta-card slots", async () => {
    const template = await resolveSceneTemplate("builtin:cta-card", { fs: emptyFs })
    expect(template?.slots).toEqual(["title", "cta"])
  })

  it("returns null + warns for an unknown ref", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const template = await resolveSceneTemplate("builtin:does-not-exist", { fs: emptyFs })
    expect(template).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("returns null + warns for an unrecognised scheme", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const template = await resolveSceneTemplate("nope:foo", { fs: emptyFs })
    expect(template).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("falls back a bare name (no scheme) to builtin:<name>", async () => {
    const bare = await resolveSceneTemplate("hero-split", { fs: emptyFs })
    const explicit = await resolveSceneTemplate("builtin:hero-split", { fs: emptyFs })
    expect(bare).not.toBeNull()
    expect(bare?.id).toBe(explicit?.id)
    expect(bare?.source).toBe(explicit?.source)
  })

  it("resolves ws:<path> against the given workspace filesystem, deriving slots from the body", async () => {
    const fs = memoryFs({
      "_scenes/cold-open.md": "---\ntemplate: true\n---\n<h1>{{title}}</h1><p>{{kicker}}</p>",
    })
    const template = await resolveSceneTemplate("ws:_scenes/cold-open.md", { fs })
    expect(template).not.toBeNull()
    expect(template?.id).toBe("ws:_scenes/cold-open.md")
    expect(template?.source).toContain("{{title}}")
    expect(template?.slots.sort()).toEqual(["kicker", "title"])
  })

  it("excludes `$`-prefixed designkit-bridge refs from ws: derived slots", async () => {
    const fs = memoryFs({
      "_scenes/branded.md":
        "---\ntemplate: true\n---\n<h1 style=\"color:{{$design.colors.accent}}\">{{title}}</h1>",
    })
    const template = await resolveSceneTemplate("ws:_scenes/branded.md", { fs })
    expect(template).not.toBeNull()
    // `$design.colors.accent` is contributed by renderCanva, not author data.
    expect(template?.slots).toEqual(["title"])
  })

  it("returns null + warns when the ws: path doesn't exist", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const template = await resolveSceneTemplate("ws:_scenes/missing.md", { fs: emptyFs })
    expect(template).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("refuses a ws: path that escapes the workspace via .. (no fs read)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const exists = vi.fn(async () => true)
    const readFile = vi.fn(async () => "secret")
    const guardedFs: FilesystemLike = { ...memoryFs({}), exists, readFile }

    const template = await resolveSceneTemplate("ws:../../../../etc/passwd", { fs: guardedFs })

    expect(template).toBeNull()
    // Refused before ever touching the filesystem.
    expect(exists).not.toHaveBeenCalled()
    expect(readFile).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("escapes the workspace"))
    warn.mockRestore()
  })
})

describe("SceneTemplateRegistry.list", () => {
  it("aggregates the builtin canva refs, sorted and de-duplicated", async () => {
    const entries = await defaultSceneTemplateRegistry.list({ fs: emptyFs })
    const refs = entries.map(e => e.ref)
    expect(refs).toEqual([...refs].sort())
    expect(new Set(refs).size).toBe(refs.length)
    expect(refs).toContain("builtin:hero")
    expect(refs).toContain("builtin:hero-split")
    expect(refs).toContain("builtin:cta-card")
  })

  it("a fresh registry with no registered scheme resolves nothing and lists nothing", async () => {
    const registry = new SceneTemplateRegistry()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await registry.resolve("builtin:hero", { fs: emptyFs })).toBeNull()
    expect(await registry.list({ fs: emptyFs })).toEqual([])
    warn.mockRestore()
  })

  it("createDefaultSceneTemplateRegistry() produces an independent, equally-populated registry", async () => {
    const registry = createDefaultSceneTemplateRegistry()
    const template = await registry.resolve("builtin:hero", { fs: emptyFs })
    expect(template?.slots).toEqual(["title", "subtitle"])
  })
})
