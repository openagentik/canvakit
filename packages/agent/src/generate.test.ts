import { describe, expect, it } from "vitest"
import { generate, InvalidPluginInputError, UnknownPluginTypeError } from "./generate.js"
import { createRegistry, erasePlugin } from "./registry.js"
import { makeFixturePlugin } from "./test-fixtures.js"

describe("generate", () => {
  it("resolves, validates, and renders", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    const artifact = await generate("fixture", { title: "Hello" }, { registry })
    expect(artifact.format).toBe("html")
    expect(artifact.bytes.toString()).toContain("Hello")
    // default fontSize (12) from the zod schema applies
    expect(artifact.bytes.toString()).toContain("font-size:12px")
  })

  it("throws UnknownPluginTypeError for an unregistered type", async () => {
    const registry = createRegistry([])
    await expect(generate("nope", {}, { registry })).rejects.toBeInstanceOf(
      UnknownPluginTypeError
    )
  })

  it("throws InvalidPluginInputError when input fails the plugin's schema", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    await expect(
      generate("fixture", { title: 42 }, { registry })
    ).rejects.toBeInstanceOf(InvalidPluginInputError)
  })
})
