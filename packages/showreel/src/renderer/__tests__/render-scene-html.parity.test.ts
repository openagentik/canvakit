/**
 * Parity: `renderSceneHtml` output for the ported `builtin:hero-split` /
 * `builtin:cta-card` canva must match the OLD hand-rolled `SCENE_TEMPLATES`
 * renderer (see the pre-Axis-2 `renderer/index.ts`) in every VISUAL
 * respect — same CSS rules, same colors, same structure, same text.
 *
 * Two intentional, non-visual deltas vs the old byte output (documented in
 * the Axis 2 deliverable, not asserted against here):
 *   1. Mustache's default HTML-escaping is a superset of the old
 *      hand-rolled `escapeHtml` (it also escapes `/`, `` ` ``, `=`) — a
 *      title/subtitle containing those characters renders with a few
 *      extra harmless entities.
 *   2. The accent color now flows through `$design.colors.accent`
 *      (designkit's context bridge) instead of a raw JS template-literal
 *      interpolation, and `brand.fonts` markup is appended right before
 *      `</head>` by `renderCanva` rather than being spliced in earlier by
 *      the old `scenePage()` — both land in the same place in `<head>`,
 *      neither changes anything the browser paints.
 */
import { describe, expect, it } from "vitest"

import type { Brand, SceneItem } from "../../core/index.js"
import { renderSceneHtml } from "../index.js"

const brand: Brand = { tokens: { accent: "#5B8CFF" } }

describe("renderSceneHtml — hero-split parity with the old SCENE_TEMPLATES", () => {
  const item: SceneItem = {
    kind: "scene",
    id: "intro",
    template: "hero-split",
    data: { title: "Naia", subtitle: "Relational AI" },
    duration: 2500,
  }

  it("keeps the exact old markup + CSS rules, with the accent value unchanged", async () => {
    const html = await renderSceneHtml(item, brand)

    expect(html).toContain("<!doctype html>")
    expect(html).toContain('<meta charset="utf-8" />')
    expect(html).toContain(
      "font-family: -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif;"
    )
    expect(html).toContain(".hero-split { display: flex; width: 100%; height: 100%; }")
    expect(html).toContain(
      ".hero-split__panel { flex: 1; display: flex; align-items: center; justify-content: center; padding: 4vw; }"
    )
    expect(html).toContain(".hero-split__panel--accent { background: #5B8CFF; color: #ffffff; }")
    expect(html).toContain(".hero-split__panel--dark { background: #0a0a0f; color: #e6e6f0; }")
    expect(html).toContain(".hero-split h1 { font-size: 4vw; font-weight: 700; margin: 0; }")
    expect(html).toContain(".hero-split p { font-size: 2vw; margin: 0; }")
    expect(html).toContain('<div class="hero-split">')
    expect(html).toContain('<div class="hero-split__panel hero-split__panel--accent"><h1>Naia</h1></div>')
    expect(html).toContain('<div class="hero-split__panel hero-split__panel--dark"><p>Relational AI</p></div>')
  })

  it("falls back to the old #5B8CFF default when the brand has no accent token", async () => {
    const html = await renderSceneHtml(item, { tokens: {} })
    expect(html).toContain(".hero-split__panel--accent { background: #5B8CFF; color: #ffffff; }")
  })

  it("still resolves via the bare legacy name (no scheme prefix)", async () => {
    const html = await renderSceneHtml(item, brand)
    const viaBareName = await renderSceneHtml({ ...item, template: "hero-split" }, brand)
    expect(viaBareName).toBe(html)
  })
})

describe("renderSceneHtml — cta-card parity with the old SCENE_TEMPLATES", () => {
  const item: SceneItem = {
    kind: "scene",
    id: "outro",
    template: "cta-card",
    data: { title: "Join the waitlist", cta: "Get started" },
    duration: 2000,
  }

  it("keeps the exact old markup + CSS rules", async () => {
    const html = await renderSceneHtml(item, brand)

    expect(html).toContain(
      ".cta-card { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #0a0a0f; }"
    )
    expect(html).toContain(".cta-card__box { text-align: center; color: #ffffff; }")
    expect(html).toContain(".cta-card h1 { font-size: 5vw; font-weight: 700; margin: 0 0 1.5vw; }")
    expect(html).toContain(
      ".cta-card__cta { display: inline-block; padding: 1vw 3vw; border-radius: 999px; background: #5B8CFF; font-size: 2vw; font-weight: 600; }"
    )
    expect(html).toContain('<h1>Join the waitlist</h1>')
    expect(html).toContain('<div class="cta-card__cta">Get started</div>')
  })

  it("omits the cta div entirely when cta is absent — same as the old ternary", async () => {
    const html = await renderSceneHtml({ ...item, data: { title: "Just a title" } }, brand)
    // The static `.cta-card__cta` CSS RULE is always present (it's part of
    // the stylesheet, not data-driven) — only the DATA-DRIVEN <div> should
    // vanish, same as the old `cta ? <div class="cta-card__cta">…</div> : ""`.
    expect(html).not.toContain('<div class="cta-card__cta">')
    expect(html).toContain("<h1>Just a title</h1>")
  })
})
