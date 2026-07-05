import { describe, expect, it } from "vitest"
import { createRegistry, erasePlugin, PluginSourceRegistry, staticPluginSource } from "./registry.js"
import { makeFixturePlugin } from "./test-fixtures.js"

describe("PluginSourceRegistry", () => {
  it("resolves a plugin registered via registerPlugin", async () => {
    const registry = new PluginSourceRegistry()
    registry.registerPlugin(makeFixturePlugin())
    const plugin = await registry.resolve("fixture")
    expect(plugin?.type).toBe("fixture")
  })

  it("returns null for an unknown type", async () => {
    const registry = new PluginSourceRegistry()
    const plugin = await registry.resolve("does-not-exist")
    expect(plugin).toBeNull()
  })

  it("tries sources in registration order — first registered wins", async () => {
    const registry = new PluginSourceRegistry()
    const first = erasePlugin(makeFixturePlugin())
    const second = erasePlugin(makeFixturePlugin())
    registry.register(staticPluginSource("first", [first]))
    registry.register(staticPluginSource("second", [second]))
    const resolved = await registry.resolve("fixture")
    expect(resolved).toBe(first)
  })

  it("falls through to a later source when an earlier one doesn't know the type", async () => {
    const registry = new PluginSourceRegistry()
    registry.register(staticPluginSource("empty", []))
    const fixture = erasePlugin(makeFixturePlugin())
    registry.register(staticPluginSource("fixtures", [fixture]))
    const resolved = await registry.resolve("fixture")
    expect(resolved).toBe(fixture)
  })

  it("skips a source whose resolve() throws and keeps trying the rest", async () => {
    const registry = new PluginSourceRegistry()
    registry.register({
      name: "broken",
      resolve() {
        throw new Error("boom")
      },
    })
    const fixture = erasePlugin(makeFixturePlugin())
    registry.register(staticPluginSource("fixtures", [fixture]))
    const resolved = await registry.resolve("fixture")
    expect(resolved).toBe(fixture)
  })

  it("list() aggregates and de-duplicates types across sources", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    registry.register(staticPluginSource("dup", [erasePlugin(makeFixturePlugin())]))
    const types = await registry.list()
    expect(types).toEqual(["fixture"])
  })

  it("list() skips a source whose list() throws", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    registry.register({
      name: "broken-list",
      resolve: () => null,
      list() {
        throw new Error("boom")
      },
    })
    const types = await registry.list()
    expect(types).toEqual(["fixture"])
  })
})
