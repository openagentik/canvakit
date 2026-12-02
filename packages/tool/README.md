# @canvakit/tool

canvakit render as an **agentproto primitive**. A deck template + a content
source + a swappable brand theme in, a PDF out — exposed as an AIP-14 tool
contract (`render_deck`) plus an AIP-30 builtin driver, wrapping
[`@canvakit/export`](../export)'s programmatic render.

The standalone `decks/*/render.mjs` is JS glue: it string-swaps a theme path in a
template's frontmatter, writes a temp file, and shells out to the `canvakit` CLI.
This package is the in-process, typed equivalent — no temp file, no subprocess —
and projects the same body to any driver transport (builtin / cli / http / mcp /
sdk) or host adapter (`toMastraTool`, `toAiSdkTool`) without a rewrite.

## Use

### As a plain function

```ts
import { renderDeck } from "@canvakit/tool"

const { path, bytes } = await renderDeck({
  template: "decks/acme/deck.canvakit.html",
  theme: "acme", // → themes/acme.theme.json next to the template
  out: "decks/acme/deck.pdf", // default: deck-<brand>.pdf next to the template
})
```

### Through the agentproto tool path

```ts
import { runTool } from "@agentproto/driver"
import { render_deck, renderDeckDriver } from "@canvakit/tool"

const result = await runTool({
  tool: render_deck,
  candidates: [renderDeckDriver],
  input: { template, theme: "acme", out },
})
// input is validated against the contract's zod schema before dispatch
```

## Contract

`render_deck` (AIP-14):

| field      | value                                       |
| ---------- | ------------------------------------------- |
| input      | `{ template, theme?, data?, out? }`         |
| output     | `{ path, bytes, format: "pdf" }`            |
| mutates    | `["file:out"]` (writes a PDF)               |
| idempotent | `true`                                      |

A **theme** is a bare brand name — resolved to `themes/<name>.theme.json` next to
the template — or an explicit theme path. Optional **data** overrides the
template's default content source. Vendor-neutral: no brand names live in this
package; a template's structure + content stay agnostic and the theme file
carries the brand tokens (colors, fonts, logo, mascot). Swap the theme to reskin
the same deck.

## Exports

- `renderDeck(opts)` — the plain async render primitive.
- `render_deck` — the AIP-14 `defineTool` contract handle.
- `renderDeckDriver` — the AIP-30 builtin `defineDriver` binding, dispatched via
  `runTool`.

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0 future
license: free for any use except offering a competing product or service, and
each version becomes Apache-2.0 two years after its release. Copyright AGENTIK SAS.
