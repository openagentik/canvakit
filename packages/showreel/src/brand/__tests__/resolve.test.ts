import { describe, expect, it } from "vitest"

import type { Brand } from "../../core/index.js"
import type { ResolveBrandContext } from "../resolve.js"
import { resolveBrand } from "../resolve.js"

/** A `fs` that throws on any call — proves a `dk:` resolution never touches it. */
function throwingFs(): ResolveBrandContext["fs"] {
  const fail = (method: string): (() => never) => {
    return () => {
      throw new Error(`unexpected fs.${method} call`)
    }
  }
  return {
    readFile: fail("readFile"),
    writeFile: fail("writeFile"),
    exists: fail("exists"),
    readdir: fail("readdir"),
  }
}

describe("resolveBrand", () => {
  it('resolves "dk:heritage" to a non-empty Brand without touching fs', async () => {
    const brand = await resolveBrand("dk:heritage", { fs: throwingFs() })
    expect(Object.keys(brand.tokens).length).toBeGreaterThan(0)
    expect(brand.tokens.accent).toBe("#8B1A1A")
    expect(brand.preset).toBe("dk:heritage")
  })

  it("returns an inline Brand object unchanged (identity)", async () => {
    const brand: Brand = { preset: "naia", tokens: { accent: "#5B8CFF" } }
    const resolved = await resolveBrand(brand, { fs: throwingFs() })
    expect(resolved).toBe(brand)
  })

  it("throws a readable error for an unresolvable ref", async () => {
    await expect(
      resolveBrand("dk:does-not-exist", { fs: throwingFs() })
    ).rejects.toThrow(/brand ref "dk:does-not-exist" unresolved/)
  })
})
