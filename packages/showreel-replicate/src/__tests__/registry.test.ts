/**
 * `RendererRegistry` — resolves each built-in style to a usable
 * `VisualRenderer`, never throws on an unknown name, and proves a brand-new
 * style plugs in via `register()` with zero `@canvakit/showreel` change.
 */

import { describe, expect, it, vi } from "vitest"

import type { RenderedClip, SceneItem, VisualRenderer } from "@canvakit/showreel"

import { createDefaultRendererRegistry, RendererRegistry } from "../registry.js"

describe("RendererRegistry", () => {
  it("resolves replicate-anime / replicate-anime-still / html-still / agentic to a usable VisualRenderer", () => {
    const registry = createDefaultRendererRegistry()

    for (const name of ["replicate-anime", "replicate-anime-still", "html-still", "agentic"]) {
      const renderer = registry.resolve(name)
      expect(renderer, `resolve("${name}")`).not.toBeNull()
      expect(typeof renderer?.renderScene).toBe("function")
    }

    expect(registry.list()).toEqual(["agentic", "html-still", "replicate-anime", "replicate-anime-still"])
  })

  it("never throws on an unknown style — warns and returns null", () => {
    const registry = createDefaultRendererRegistry()
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
      const renderer = registry.resolve("does-not-exist")
      expect(renderer).toBeNull()
      expect(warnSpy).toHaveBeenCalledOnce()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it("a brand-new dummy style plugs in via register() with zero @canvakit/showreel change", async () => {
    const registry = new RendererRegistry()

    const dummyRenderer: VisualRenderer = {
      async renderScene(item: SceneItem): Promise<RenderedClip> {
        return { clipPath: `/tmp/${item.id}.mp4`, durationMs: item.duration }
      },
    }
    registry.register({ name: "dummy-style", makeRenderer: () => dummyRenderer })

    expect(registry.has("dummy-style")).toBe(true)
    const resolved = registry.resolve("dummy-style")
    expect(resolved).toBe(dummyRenderer)

    const item: SceneItem = { kind: "scene", id: "s1", template: "replicate:anime", data: {}, duration: 500 }
    const clip = await resolved?.renderScene(item, { tokens: {} })
    expect(clip).toEqual({ clipPath: "/tmp/s1.mp4", durationMs: 500 })
  })
})
