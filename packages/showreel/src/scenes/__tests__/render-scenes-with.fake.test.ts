/**
 * Unit test for `renderScenesWith` against a FAKE `VisualRenderer` — no
 * Chrome, no ffmpeg. Proves the injection seam itself: the walk calls
 * `renderer.renderScene` exactly once per scene item, in order, and
 * accumulates the deterministic timeline from `startOffsetMs` using each
 * item's declared `duration` (never the fake's return value).
 */

import { describe, expect, it, vi } from "vitest"

import type { Brand, SceneItem } from "../../core/index.js"
import type { RenderedClip, VisualRenderer } from "../../renderer/index.js"
import { renderScenesWith } from "../index.js"

describe("renderScenesWith", () => {
  it("calls the injected VisualRenderer once per scene and builds the deterministic timeline", async () => {
    const brand: Brand = { tokens: { accent: "#5B8CFF" } }
    const items: SceneItem[] = [
      {
        kind: "scene",
        id: "intro",
        template: "hero-split",
        data: { title: "Naia" },
        duration: 800,
      },
      {
        kind: "scene",
        id: "outro",
        template: "cta-card",
        data: { title: "Go" },
        duration: 600,
      },
    ]

    const renderScene = vi
      .fn<VisualRenderer["renderScene"]>()
      .mockImplementation(async (item): Promise<RenderedClip> => ({
        clipPath: `/tmp/fake-${item.id}.mp4`,
        durationMs: item.duration,
      }))
    const fakeRenderer: VisualRenderer = { renderScene }

    const result = await renderScenesWith(fakeRenderer, items, brand, 1000)

    expect(renderScene).toHaveBeenCalledTimes(2)
    expect(renderScene).toHaveBeenNthCalledWith(1, items[0], brand)
    expect(renderScene).toHaveBeenNthCalledWith(2, items[1], brand)

    expect(result.timeline).toEqual([
      { id: "intro", kind: "scene", startMs: 1000, endMs: 1800 },
      { id: "outro", kind: "scene", startMs: 1800, endMs: 2400 },
    ])
    expect(result.clipPaths).toEqual([
      "/tmp/fake-intro.mp4",
      "/tmp/fake-outro.mp4",
    ])
  })
})
