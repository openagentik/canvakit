import { afterEach, describe, expect, it, vi } from "vitest"
import {
  _clearToolRegistry,
  createToolRegistry,
  invokeTool,
  listRegisteredTools,
  registerTool,
  resolveToolRef,
  unregisterTool,
} from "./registry.js"

afterEach(() => _clearToolRegistry())

describe("registerTool + resolveToolRef precedence", () => {
  it("exact flat id beats any wildcard", async () => {
    const flat = vi.fn(async () => "flat")
    const wildcard = vi.fn(async () => "wildcard")
    registerTool("*", wildcard)
    registerTool("searchFlights", flat)

    expect(await invokeTool("searchFlights", {}, {})).toBe("flat")
    expect(flat).toHaveBeenCalledOnce()
    expect(wildcard).not.toHaveBeenCalled()
  })

  it("longest-prefix wildcard wins over shorter one", async () => {
    const shallow = vi.fn(async () => "shallow")
    const deep = vi.fn(async () => "deep")
    registerTool("stripe.*", shallow)
    registerTool("stripe.customers.*", deep)

    expect(await invokeTool("stripe.customers.list", {}, {})).toBe("deep")
    expect(await invokeTool("stripe.mrr", {}, {})).toBe("shallow")
  })

  it("catch-all '*' matches when nothing else does", async () => {
    const catchAll = vi.fn(async () => "catch")
    registerTool("*", catchAll)
    registerTool("stripe.*", async () => "stripe")

    expect(await invokeTool("rando", {}, {})).toBe("catch")
    expect(await invokeTool("stripe.mrr", {}, {})).toBe("stripe")
  })

  it("mcp refs match mcp:// wildcards", async () => {
    const mcp = vi.fn(async () => "mcp")
    registerTool("mcp://weather/*", mcp)
    expect(await invokeTool("mcp://weather/current", {}, {})).toBe("mcp")
    expect(await invokeTool("not-mcp", {}, {})).toBeNull()
  })

  it("returns null when nothing matches", async () => {
    expect(await invokeTool("absent", {}, {})).toBeNull()
  })

  it("re-registering the same match replaces the resolver (hot reload)", async () => {
    registerTool("searchFlights", async () => "v1")
    registerTool("searchFlights", async () => "v2")
    expect(await invokeTool("searchFlights", {}, {})).toBe("v2")
  })

  it("forwards params and context to the resolver", async () => {
    const received: Array<[string, unknown, unknown]> = []
    registerTool("t.*", async (ref, params, ctx) => {
      received.push([ref, params, ctx])
      return null
    })
    await invokeTool(
      "t.do",
      { x: 1 },
      { scopeId: "guild-1", extra: { trace: "t1" } }
    )
    expect(received).toEqual([
      ["t.do", { x: 1 }, { scopeId: "guild-1", extra: { trace: "t1" } }],
    ])
  })

  it("unregisterTool removes the mapping", async () => {
    registerTool("x", async () => "x")
    expect(await invokeTool("x", {}, {})).toBe("x")
    expect(unregisterTool("x")).toBe(true)
    expect(await invokeTool("x", {}, {})).toBeNull()
  })

  it("listRegisteredTools reflects registrations", () => {
    registerTool("a", async () => "a")
    registerTool("b.*", async () => "b")
    registerTool("mcp://m/*", async () => "m")
    expect(listRegisteredTools()).toEqual([
      { match: "a", kind: "flat" },
      { match: "b.*", kind: "wildcard" },
      { match: "mcp://m/*", kind: "mcp" },
    ])
  })

  it("resolveToolRef returns the function (for introspection)", () => {
    const fn = async () => "x"
    registerTool("x", fn)
    expect(resolveToolRef("x")).toBe(fn)
  })
})

describe("ToolRegistry instance isolation", () => {
  it("two registries don't share state", async () => {
    const a = createToolRegistry()
    const b = createToolRegistry()
    a.register("shared", async () => "a")
    b.register("shared", async () => "b")
    expect(await a.invoke("shared", {}, {})).toBe("a")
    expect(await b.invoke("shared", {}, {})).toBe("b")
  })

  it("instance registrations don't leak into the default singleton", async () => {
    const inst = createToolRegistry()
    inst.register("instance-only", async () => "from-instance")
    // The default singleton has nothing registered for this ref.
    expect(await invokeTool("instance-only", {}, {})).toBeNull()
    expect(await inst.invoke("instance-only", {}, {})).toBe("from-instance")
  })

  it("instance honours the same precedence rules as the singleton", async () => {
    const reg = createToolRegistry()
    reg.register("*", async () => "catch")
    reg.register("stripe.*", async () => "stripe")
    reg.register("stripe.customers.list", async () => "exact")
    expect(await reg.invoke("stripe.customers.list", {}, {})).toBe("exact")
    expect(await reg.invoke("stripe.charges", {}, {})).toBe("stripe")
    expect(await reg.invoke("rando", {}, {})).toBe("catch")
  })
})
