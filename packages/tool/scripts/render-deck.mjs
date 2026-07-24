#!/usr/bin/env node
/**
 * Prove the primitive: render the Mozza (and Ferrari) deck THROUGH the
 * agentproto tool path — not the plain fn. We dispatch the `render_deck`
 * contract via the AIP-30 resolver (`runTool`) against `renderDeckDriver`,
 * exactly as a host runtime would.
 *
 *   node scripts/render-deck.mjs [brand] [out.pdf]
 *
 * With no args it renders both mozza → deck-mozza-ap.pdf and
 * ferrari → deck-ferrari-ap.pdf next to the deck.
 */
import { fileURLToPath } from "node:url"
import { dirname, join, resolve } from "node:path"

import { runTool } from "@agentproto/driver"
import { render_deck, renderDeckDriver } from "@canvakit/tool"

const here = dirname(fileURLToPath(import.meta.url))
// packages/tool/scripts → repo deck dir
const deckDir = resolve(here, "../../../decks/jeremy-mozza")
const template = join(deckDir, "deck.canvakit.html")

async function render(theme, out) {
  const result = await runTool({
    tool: render_deck,
    candidates: [renderDeckDriver],
    input: { template, theme, out: join(deckDir, out) },
  })
  console.log(`✓ ${theme} → ${out}  (${result.bytes} bytes)`)
  return result
}

const brand = process.argv[2]
const outArg = process.argv[3]

if (brand) {
  await render(brand, outArg ?? `deck-${brand}-ap.pdf`)
} else {
  await render("mozza", "deck-mozza-ap.pdf")
  await render("ferrari", "deck-ferrari-ap.pdf")
}
