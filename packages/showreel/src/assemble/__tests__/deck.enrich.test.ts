/**
 * `buildDeckHtml` — asserts the deck's per-item pages carry each scene's
 * `data` (title/subtitle) and its narration script text, sourced from the
 * declared `timeline` (measured/audio only carry timing, not the original
 * config content). Pure function, no Chrome/ffmpeg — asserts on the
 * intermediate HTML directly rather than exporting a real PDF.
 */

import { describe, expect, it } from "vitest"

import type { MeasuredTimeline, TimelineItem } from "../../core/index.js"
import type { CaptureResult } from "../../browser/index.js"
import type { AudioResult } from "../../audio/index.js"
import { buildDeckHtml } from "../index.js"

describe("buildDeckHtml", () => {
  it("threads each scene's title/subtitle and its narration script text into the deck", () => {
    const measured: MeasuredTimeline = [
      { id: "intro", kind: "scene", startMs: 0, endMs: 3000 },
      { id: "demo", kind: "capture", startMs: 3000, endMs: 6000 },
    ]

    const timeline: TimelineItem[] = [
      {
        kind: "scene",
        id: "intro",
        template: "hero-split",
        data: { title: "Naia", subtitle: "Your relational AI companion" },
        duration: 3000,
        narration: "Meet Naia, an AI that actually listens.",
      },
      {
        kind: "capture",
        id: "demo",
        record: { fps: 30, maxDuration: 20000 },
        steps: [{ action: "waitFor", selector: "body", timeout: 15000 }],
        narration: "Here's Naia responding in real time.",
      },
    ]

    const captures: CaptureResult[] = [
      {
        timeline: [{ id: "demo", kind: "capture", startMs: 3000, endMs: 6000 }],
        screenshots: [],
        screencastPath: "/fake/demo.mp4",
      },
    ]

    const audio: AudioResult = {
      narration: [
        { id: "intro", path: "/fake/narr-intro.mp3", startMs: 0, durationMs: 1800 },
        { id: "demo", path: "/fake/narr-demo.mp3", startMs: 3000, durationMs: 1600 },
      ],
      musicPath: "/fake/music.mp3",
    }

    const html = buildDeckHtml(measured, captures, audio, timeline)

    expect(html).toContain("Naia")
    expect(html).toContain("Your relational AI companion")
    expect(html).toContain("Meet Naia, an AI that actually listens.")
    expect(html).toContain("Here&#39;s Naia responding in real time.")

    const pageCount = (html.match(/<section class="deck-page">/g) ?? []).length
    expect(pageCount).toBe(measured.length)
  })

  it("falls back to the item id when a scene has no title, and omits narration markup when none is declared", () => {
    const measured: MeasuredTimeline = [{ id: "outro", kind: "scene", startMs: 0, endMs: 1000 }]
    const timeline: TimelineItem[] = [
      { kind: "scene", id: "outro", template: "hero-split", data: {}, duration: 1000 },
    ]
    const audio: AudioResult = { narration: [], musicPath: "/fake/music.mp3" }

    const html = buildDeckHtml(measured, [], audio, timeline)

    expect(html).toContain(">outro<")
    // the CSS block always declares these classes — assert no page actually
    // emits the elements (the opening tag), not just the class name.
    expect(html).not.toContain('<p class="deck-page__narration">')
    expect(html).not.toContain('<p class="deck-page__subtitle">')
  })
})
