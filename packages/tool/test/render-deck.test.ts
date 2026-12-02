import { existsSync, promises as fs } from "node:fs"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, it } from "vitest"

import { runTool } from "@agentproto/driver"
import {
  render_deck,
  renderDeck,
  renderDeckDriver,
  type RenderDeckOutput,
} from "../src/index.js"

const here = path.dirname(fileURLToPath(import.meta.url))
// The real-render block needs a themed deck that is not part of this
// repository: point CANVAKIT_DECK_DIR at a folder holding deck.canvakit.html
// with "mozza" and "ferrari" themes to run it.
const deckDir = path.resolve(process.env.CANVAKIT_DECK_DIR ?? path.join(here, "../../../decks/sample"))
const template = path.join(deckDir, "deck.canvakit.html")
const hasDeck = existsSync(template)

const written: string[] = []
afterAll(async () => {
  await Promise.all(written.map(p => fs.rm(p, { force: true })))
})

describe("render_deck contract + driver wiring", () => {
  it("is an AIP-14 tool handle with the declared IO", () => {
    expect(render_deck.id).toBe("render_deck")
    expect(render_deck.inputSchema).toBeDefined()
    expect(render_deck.outputSchema).toBeDefined()
    // Declares its side effect (writes a file) — not a pure read.
    expect(render_deck.mutates).toContain("file:out")
  })

  it("is a builtin driver that implements the contract", () => {
    expect(renderDeckDriver.kind).toBe("builtin")
    expect(renderDeckDriver.implements.map(e => e.tool)).toContain("render_deck")
    expect(typeof renderDeckDriver.execute["render_deck"]).toBe("function")
  })

  it("rejects input that violates the contract schema", async () => {
    await expect(
      runTool({
        tool: render_deck,
        candidates: [renderDeckDriver],
        // `template` is required — omitting it must be refused by the host.
        input: { theme: "mozza" },
      })
    ).rejects.toThrow()
  })
})

describe.skipIf(!hasDeck)("render_deck renders a real PDF through the agentproto path", () => {
  it(
    "renders the Mozza deck via runTool → a valid PDF",
    async () => {
      const out = path.join(deckDir, ".test-deck-mozza-ap.pdf")
      written.push(out)
      const result = (await runTool({
        tool: render_deck,
        candidates: [renderDeckDriver],
        input: { template, theme: "mozza", out },
      })) as RenderDeckOutput

      expect(result.format).toBe("pdf")
      expect(result.bytes).toBeGreaterThan(10_000)

      const bytes = await fs.readFile(out)
      expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-")
      expect(bytes.length).toBe(result.bytes)
    },
    120_000
  )

  it(
    "switches theme (ferrari) through the plain primitive",
    async () => {
      const out = path.join(deckDir, ".test-deck-ferrari-ap.pdf")
      written.push(out)
      const result = await renderDeck({ template, theme: "ferrari", out })
      const bytes = await fs.readFile(out)
      expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-")
      expect(result.bytes).toBeGreaterThan(10_000)
    },
    120_000
  )
})
