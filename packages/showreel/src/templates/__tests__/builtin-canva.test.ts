import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import type { FilesystemLike } from "@canvakit/core"

import {
  deriveBuiltinScenes,
  generateBuiltinScenesModule,
} from "../../../scripts/gen-builtin-scenes.lib.mjs"
import type { Brand } from "../../core/index.js"
import { resolveSceneTemplate } from "../registry.js"
import { renderCanva } from "../render-canva.js"

const here = path.dirname(fileURLToPath(import.meta.url))
const packageRoot = path.join(here, "..", "..", "..")
const scenesDir = path.join(packageRoot, "scenes")
const generatedFile = path.join(packageRoot, "src", "templates", "builtin-scenes.generated.ts")

const emptyFs: FilesystemLike = {
  async readFile(): Promise<string> {
    throw new Error("not used")
  },
  async exists() {
    return false
  },
  async writeFile() {},
  async readdir() {
    return []
  },
}

const brand: Brand = { tokens: { accent: "#FF6A3D" } }

describe("codegen sync-guard", () => {
  it("builtin-scenes.generated.ts matches scenes/*.md — regenerate with `pnpm gen:scenes` if this fails", () => {
    const expected = generateBuiltinScenesModule(scenesDir)
    const actual = readFileSync(generatedFile, "utf8")
    expect(actual).toBe(expected)
  })
})

describe("gen-builtin-scenes.lib — frontmatter overrides", () => {
  it("uses an explicit `slots:` frontmatter override instead of the derived body references", () => {
    const scenes = deriveBuiltinScenes([
      {
        id: "custom",
        raw: "---\ntemplate: true\nslots: [foo, bar]\n---\n{{#foo}}{{.}}{{/foo}}",
      },
    ])
    expect(scenes.custom?.slots).toEqual(["foo", "bar"])
  })

  it("flattens `aliases:` onto the generated scene entry", () => {
    const scenes = deriveBuiltinScenes([
      { id: "custom", raw: "---\ntemplate: true\naliases: [c1, c2]\n---\n{{title}}" },
    ])
    expect(scenes.custom?.aliases).toEqual(["c1", "c2"])
  })

  it("carries `defaults:` through onto the generated scene entry", () => {
    const scenes = deriveBuiltinScenes([
      { id: "custom", raw: "---\ntemplate: true\ndefaults: { align: left }\n---\n{{title}}" },
    ])
    expect(scenes.custom?.defaults).toEqual({ align: "left" })
  })

  it("excludes `$`-prefixed design-bridge references from the derived slots", () => {
    const scenes = deriveBuiltinScenes([
      {
        id: "custom",
        raw: "---\ntemplate: true\n---\n<style>{{$design.colors.accent}}</style>{{title}}",
      },
    ])
    expect(scenes.custom?.slots).toEqual(["title"])
  })
})

describe.each([
  {
    id: "stat",
    slots: ["value", "label", "caption"],
    data: { value: "42%", label: "faster onboarding", caption: "vs. last quarter" },
  },
  {
    id: "quote",
    slots: ["quote", "author", "role"],
    data: { quote: "Ship it.", author: "Ada Lovelace", role: "Founding Engineer" },
  },
  {
    id: "bullets",
    slots: ["title", "bullets"],
    data: { title: "Why now", bullets: ["Faster", "Cheaper", "Safer"] },
  },
  {
    id: "chapter",
    slots: ["index", "kicker", "title"],
    data: { index: "02", kicker: "Section two", title: "The Market" },
  },
  {
    id: "code",
    slots: ["title", "lang", "code"],
    data: { title: "Quickstart", lang: "ts", code: "console.log(1)" },
  },
  {
    id: "comparison",
    slots: ["title", "leftTitle", "left", "rightTitle", "right"],
    data: {
      title: "Before and after",
      leftTitle: "Before",
      left: "Manual triage",
      rightTitle: "After",
      right: "Automated triage",
    },
  },
])("builtin:$id", ({ id, slots, data }) => {
  it("resolves to a non-empty canva with the expected slots", async () => {
    const template = await resolveSceneTemplate(`builtin:${id}`, { fs: emptyFs })
    expect(template).not.toBeNull()
    expect(template?.source.length).toBeGreaterThan(0)
    expect(template?.slots).toEqual(slots)
  })

  it("renders every injected data field plus the brand accent", async () => {
    const template = await resolveSceneTemplate(`builtin:${id}`, { fs: emptyFs })
    if (!template) throw new Error(`builtin:${id} must resolve`)

    const html = await renderCanva(template, data, brand)

    for (const value of Object.values(data)) {
      if (Array.isArray(value)) {
        for (const item of value) expect(html).toContain(item)
      } else {
        expect(html).toContain(value)
      }
    }
    expect(html).toContain("#FF6A3D")
    expect(html).toContain("<!doctype html>")
  })
})

describe("code canva — escapes rather than executes", () => {
  it("HTML-escapes the code slot instead of rendering raw markup", async () => {
    const template = await resolveSceneTemplate("builtin:code", { fs: emptyFs })
    if (!template) throw new Error("builtin:code must resolve")

    const html = await renderCanva(
      template,
      { title: "XSS check", lang: "html", code: "<img src=x onerror=alert(1)>" },
      brand
    )

    expect(html).not.toContain("<img src=x onerror=alert(1)>")
    expect(html).toContain("&lt;img")
    expect(html).toContain("&gt;")
  })
})
