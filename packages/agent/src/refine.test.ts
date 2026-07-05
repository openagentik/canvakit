import { describe, expect, it } from "vitest"
import { StubCritic } from "./critic.js"
import { refine, PluginNotRefinableError } from "./refine.js"
import { createRegistry, erasePlugin } from "./registry.js"
import { UnknownPluginTypeError, InvalidPluginInputError } from "./generate.js"
import { makeFixturePlugin } from "./test-fixtures.js"

describe("refine", () => {
  it("converges after the critic's scripted passes, applying edits each round", async () => {
    const counters = { renders: 0, previews: 0 }
    const registry = createRegistry([erasePlugin(makeFixturePlugin(counters))])
    const critic = new StubCritic({
      passes: 2,
      edits: [{ path: "fontSize", value: 18 }],
    })

    const result = await refine(
      "fixture",
      { title: "Resume", fontSize: 10 },
      { registry, critic }
    )

    expect(result.converged).toBe(true)
    // 2 scripted (non-done) passes + 1 final done pass = 3 preview calls.
    expect(result.rounds).toHaveLength(3)
    expect(result.rounds[0]?.done).toBe(false)
    expect(result.rounds[1]?.done).toBe(false)
    expect(result.rounds[2]?.done).toBe(true)
    // The edit (fontSize: 18) applied twice, then rendered once at the end.
    expect(result.artifact.bytes.toString()).toContain("font-size:18px")
    expect(counters.previews).toBe(3)
    expect(counters.renders).toBe(1)
  })

  it("stops immediately when the critic is done on the first pass (no edits applied)", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    const critic = new StubCritic({ passes: 0 })

    const result = await refine("fixture", { title: "Resume" }, { registry, critic })

    expect(result.converged).toBe(true)
    expect(result.rounds).toHaveLength(1)
    expect(result.artifact.bytes.toString()).toContain("font-size:12px")
  })

  it("stops when the critic proposes no edits even if not done (nothing left to try)", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    // passes: 3 but edits: [] — critic never converges AND never edits.
    const critic = new StubCritic({ passes: 3, edits: [] })

    const result = await refine("fixture", { title: "Resume" }, { registry, critic })

    expect(result.converged).toBe(false)
    expect(result.rounds).toHaveLength(1)
  })

  it("respects maxRounds as a hard cap when the critic never converges", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    const critic = new StubCritic({
      passes: 100,
      edits: [{ path: "fontSize", value: 20 }],
    })

    const result = await refine(
      "fixture",
      { title: "Resume" },
      { registry, critic, maxRounds: 3 }
    )

    expect(result.converged).toBe(false)
    expect(result.rounds).toHaveLength(3)
    expect(result.artifact.bytes.toString()).toContain("font-size:20px")
  })

  it("throws UnknownPluginTypeError for an unregistered type", async () => {
    const registry = createRegistry([])
    await expect(refine("nope", {}, { registry })).rejects.toBeInstanceOf(
      UnknownPluginTypeError
    )
  })

  it("throws InvalidPluginInputError before ever calling the critic", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    await expect(
      refine("fixture", { title: 123 }, { registry })
    ).rejects.toBeInstanceOf(InvalidPluginInputError)
  })

  it("throws PluginNotRefinableError for a plugin with no refine capability", async () => {
    const plugin = makeFixturePlugin()
    delete plugin.refine
    const registry = createRegistry([erasePlugin(plugin)])
    await expect(refine("fixture", { title: "x" }, { registry })).rejects.toBeInstanceOf(
      PluginNotRefinableError
    )
  })

  it("throws PluginNotRefinableError for a plugin with refine but no preview", async () => {
    const plugin = makeFixturePlugin()
    delete plugin.preview
    const registry = createRegistry([erasePlugin(plugin)])
    await expect(refine("fixture", { title: "x" }, { registry })).rejects.toBeInstanceOf(
      PluginNotRefinableError
    )
  })

  it("defaults to a one-pass StubCritic (no edits) when no critic is injected", async () => {
    const registry = createRegistry([erasePlugin(makeFixturePlugin())])
    const result = await refine("fixture", { title: "Resume" }, { registry })
    // default StubCritic: passes=1, edits=[] — one non-done pass proposing
    // nothing, which the loop treats as "nothing left to try" and stops on.
    expect(result.rounds).toHaveLength(1)
    expect(result.rounds[0]?.done).toBe(false)
    expect(result.converged).toBe(false)
  })
})
