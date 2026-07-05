import { describe, expect, it } from "vitest"
import { z } from "zod"
import { erasePlugin } from "./types.js"
import type { CanvakitPlugin } from "./types.js"
import { makeFixturePlugin } from "./test-fixtures.js"

/** A second plugin with a completely different `In` shape, to prove erasure
 *  lets differently-typed plugins coexist in one collection. */
const otherInputSchema = z.object({ count: z.number(), label: z.string() })
type OtherInput = z.infer<typeof otherInputSchema>

function makeOtherPlugin(): CanvakitPlugin<OtherInput> {
  return {
    type: "other",
    input: otherInputSchema,
    output: "png",
    async render(input) {
      return {
        bytes: Buffer.from(`${input.label}x${input.count}`),
        format: "png",
        filename: "other.png",
      }
    },
  }
}

describe("erasePlugin", () => {
  it("erases plugins with different In types into one uniform shape", () => {
    const fixture = erasePlugin(makeFixturePlugin())
    const other = erasePlugin(makeOtherPlugin())
    const plugins = [fixture, other]
    expect(plugins.map(p => p.type)).toEqual(["fixture", "other"])
  })

  it("parse() validates against the plugin's own schema and render() round-trips", async () => {
    const other = erasePlugin(makeOtherPlugin())
    const parsed = other.parse({ count: 3, label: "x" })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) throw new Error("expected ok")
    const artifact = await other.render(parsed.value, {})
    expect(artifact.bytes.toString()).toBe("xx3")
  })

  it("parse() reports a validation error for the wrong shape, never throws", () => {
    const other = erasePlugin(makeOtherPlugin())
    const parsed = other.parse({ count: "not-a-number" })
    expect(parsed.ok).toBe(false)
  })

  it("render() rejects a value that didn't come from this plugin's own parse()", async () => {
    const fixture = erasePlugin(makeFixturePlugin())
    const other = erasePlugin(makeOtherPlugin())
    const otherParsed = other.parse({ count: 1, label: "y" })
    if (!otherParsed.ok) throw new Error("expected ok")
    await expect(fixture.render(otherParsed.value, {})).rejects.toThrow(
      /didn't come from this plugin's own parse/
    )
  })

  it("applyEdit() throws for a plugin with no refine capability", () => {
    const other = erasePlugin(makeOtherPlugin())
    const parsed = other.parse({ count: 1, label: "y" })
    if (!parsed.ok) throw new Error("expected ok")
    expect(() => other.applyEdit(parsed.value, { path: "count", value: 2 })).toThrow(
      /has no refine capability/
    )
  })

  it("preview() throws for a plugin with no preview()", async () => {
    const other = erasePlugin(makeOtherPlugin())
    const parsed = other.parse({ count: 1, label: "y" })
    if (!parsed.ok) throw new Error("expected ok")
    await expect(other.preview(parsed.value, {})).rejects.toThrow(/has no preview/)
  })

  it("hasPreview reflects whether the plugin implements preview", () => {
    expect(erasePlugin(makeFixturePlugin()).hasPreview).toBe(true)
    expect(erasePlugin(makeOtherPlugin()).hasPreview).toBe(false)
  })
})
