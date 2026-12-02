# @canvakit/core

> The template + data-source binding standard for agent-rendered UIs. Companion
> spec + reference implementation for **[canvakit.sh](https://canvakit.sh)**.

A canvakit template is a single file with YAML frontmatter that declares named
data sources (tool / static / file / query) and a body written in a pluggable
template engine (Mustache by default). At render time the resolver fetches every
source in parallel, merges results into a rendering context, and emits the body
— typically HTML, but the engine is format-agnostic.

Re-run a tool → re-render the template. No new HTML authoring. No new agent
turn. The agent builds the _template_ once; the pipeline updates the data.

See **[CANVAKIT.md](./CANVAKIT.md)** for the full spec.

## Install

```bash
pnpm add @canvakit/core
# or: npm i @canvakit/core
```

For a CLI, install [`canvakit`](https://www.npmjs.com/package/canvakit)
globally:

```bash
npm i -g canvakit
canvakit render my-template.canvakit.html
```

## Quick start

```ts
import { render, registerTool } from "@canvakit/core"

registerTool("stripe.*", async (ref, params) => {
  // hit Stripe, return whatever — the shape is your contract
  return { amount: "42,180" }
})

const template = `---
template: true
name: hello
version: 1.0.0
sources:
  stripe: { kind: tool, ref: stripe.mrr }
---
<h1>MRR: \${{stripe.amount}}</h1>
`

const { body, statuses } = await render({
  template,
  filesystem: myFsAdapter,
})

console.log(body)
// <h1>MRR: $42,180</h1>
```

## A template file

```yaml
---
template: true
name: q2-dashboard
version: 1.0.0
refreshEvery: 60s
design: dk:heritage # optional designkit hint
sources:
  flights:
    kind: tool
    ref: mcp://openweather/current # MCP-qualified tool ref
    params: { city: Paris }
  tasks:
    kind: query
    include: /tasks/**/*.md
    where: { status: todo }
    sort: -updatedAt
    limit: 10
  pricing:
    kind: file
    path: /data/plans.csv
  header:
    kind: static
    value: "Welcome back"
---
<h1>{{header}} — {{tasks.length}} open</h1> <ul>{{#tasks}}<li>{{data.title}} —
{{data.priority}}</li>{{/tasks}}</ul>
```

## Portability — tool refs are runtime-agnostic

A canvakit template declares its _tool dependencies_. Any runtime that can
resolve tool names can satisfy them:

| Ref shape                 | Resolved by                                             |
| ------------------------- | ------------------------------------------------------- |
| `searchFlights` (flat)    | Host's local tool registry                              |
| `stripe.mrr` (namespaced) | Prefix-matched resolver (`registerTool("stripe.*", …)`) |
| `mcp://server/tool`       | MCP proxy                                               |

The same template renders under Mastra, Vercel AI SDK, a CI job with fixtures,
or any MCP-speaking runtime — no per-runtime rewrite.

## Composable — canvases compose

```yaml
imports:
  mrr:     { template: widgets/mrr-card.canvakit.html }
  flights: { template: widgets/flights-card.canvakit.html, variables: { origin: LHR } }
---
{{{imports.mrr}}}
{{{imports.flights}}}
```

Each import is its own isolated render — own data sources, own theme
application, own `_data` payload. Cycle + depth protected. Statuses roll up as
`<importName>.<sourceName>`.

## Pairs with designkit (Google Stitch DESIGN.md)

Install
[`@canvakit/designkit`](https://www.npmjs.com/package/@canvakit/designkit) to
wire DESIGN.md tokens + `:root` CSS vars into every render:

```ts
import { render } from "@canvakit/core"
import { designkitExtension } from "@canvakit/designkit"

await render({
  template,
  filesystem,
  extensions: [designkitExtension()],
})
```

Active DESIGN.md flows in as `$design.*` context + an appended
`<style data-design-kit="root">:root { --color-*: ...; }</style>` block.
Templates use `var(--color-accent, #fallback)` and re-theme live. Canvakit owns
structure + binding, designkit owns style — the two evolve independently.

## Links

- **Spec** → [CANVAKIT.md](./CANVAKIT.md)
- **Playground** → [canvakit.sh/playground](https://canvakit.sh/playground)
- **Gallery** → [canvakit.sh/gallery](https://canvakit.sh/gallery)
- **CLI** → [`canvakit`](https://www.npmjs.com/package/canvakit)
- **Designkit bridge** →
  [`@canvakit/designkit`](https://www.npmjs.com/package/@canvakit/designkit)

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0 future
license: free for any use except offering a competing product or service, and
each version becomes Apache-2.0 two years after its release. Copyright AGENTIK SAS.
