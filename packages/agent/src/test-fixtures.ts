/**
 * Shared test fixtures — a minimal in-memory `CanvakitPlugin` used across
 * this package's own tests. Not exported from `index.ts`; lives beside the
 * `*.test.ts` files it supports.
 */

import { z } from "zod"
import type { Artifact, CanvakitPlugin, PluginContext } from "./types.js"

export const fixtureInputSchema = z.object({
  title: z.string(),
  fontSize: z.number().default(12),
})

export type FixtureInput = z.infer<typeof fixtureInputSchema>

/** Render counter shared across a test so assertions can check call counts. */
export interface FixtureCounters {
  renders: number
  previews: number
}

/**
 * A trivial in-memory plugin: "renders" by encoding its input as text bytes,
 * "previews" the same way (a real plugin would rasterize; this fixture just
 * needs a Buffer to hand the critic). `refine.apply` only ever touches
 * `fontSize` — the fixture's whole point is exercising the loop machinery,
 * not producing a real artifact.
 */
export function makeFixturePlugin(
  counters: FixtureCounters = { renders: 0, previews: 0 }
): CanvakitPlugin<FixtureInput> {
  return {
    type: "fixture",
    input: fixtureInputSchema,
    output: "html",
    async render(input: FixtureInput, _ctx: PluginContext): Promise<Artifact> {
      counters.renders += 1
      return {
        bytes: Buffer.from(`<h1 style="font-size:${input.fontSize}px">${input.title}</h1>`),
        format: "html",
        filename: "fixture.html",
      }
    },
    async preview(input: FixtureInput, _ctx: PluginContext): Promise<Buffer> {
      counters.previews += 1
      return Buffer.from(`preview:${input.title}:${input.fontSize}`)
    },
    refine: {
      rubric: [{ id: "readable", criterion: "Font size is at least 14px." }],
      editableScope: { fields: ["fontSize"], notes: "Only the font size may change." },
      apply(input: FixtureInput, edit) {
        if (edit.path !== "fontSize") return input
        const value = edit.value
        if (typeof value !== "number") return input
        return { ...input, fontSize: value }
      },
    },
  }
}
