/**
 * Self-contained smoke test for the scenes stage — no naia, no server.
 *
 * Renders two scenes (`hero-split`, `cta-card`) with headless Chrome and
 * asserts a deterministic timeline (durations declared, not measured) plus
 * two real, non-empty mp4 clips. Skipped (not failed) when no Chrome is
 * resolvable so CI without a browser stays green; it runs for real wherever
 * Chrome is installed.
 */

import { existsSync, statSync } from "node:fs"

import { describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "../../core/index.js"
import { findChrome } from "../../browser/index.js"
import { renderScenes } from "../index.js"

const chrome = findChrome()

describe.skipIf(!chrome)("renderScenes (smoke)", () => {
  it("renders two scenes with a deterministic timeline and real mp4 clips", async () => {
    const brand: Brand = { tokens: { accent: "#5B8CFF" } }
    const items: SceneItem[] = [
      {
        kind: "scene",
        id: "intro",
        template: "hero-split",
        data: { title: "Naia", subtitle: "x" },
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

    const result = await renderScenes(items, brand, 0)

    expect(result.timeline).toHaveLength(2)
    const [intro, outro] = result.timeline
    if (!intro || !outro) throw new Error("expected two measured timeline items")

    expect(intro).toEqual({ id: "intro", kind: "scene", startMs: 0, endMs: 800 })
    expect(outro).toEqual({ id: "outro", kind: "scene", startMs: 800, endMs: 1400 })

    expect(result.clipPaths).toHaveLength(2)
    for (const clipPath of result.clipPaths) {
      expect(existsSync(clipPath)).toBe(true)
      expect(statSync(clipPath).size).toBeGreaterThan(0)
    }
  }, 60000)
})
