# canvakit (CLI)

> Render, validate, and scaffold canvakit templates. Companion CLI for
> **[canvakit.sh](https://canvakit.sh)**.

Canvakit is the template + data-source binding standard — one file with YAML
frontmatter that declares tool/file/query/static data sources, and a body
written in a pluggable template engine (Mustache by default). See
**[CANVAKIT.md](https://canvakit.sh/spec)** for the full spec.

## Install

```bash
npm i -g @canvakit/cli
# or, use it ad-hoc:
npx @canvakit/cli <command>
```

The `bin` name is `canvakit`.

## Usage

### Scaffold a starter template

```bash
canvakit init my-dashboard
# → creates my-dashboard.canvakit.html with a working starter
```

### Render a template

```bash
canvakit render my-dashboard.canvakit.html
# → prints rendered HTML to stdout

canvakit render my-dashboard.canvakit.html -o dist/dashboard.html
# → writes to a file

canvakit render my-dashboard.canvakit.html --var title="Q2 briefing"
# → override template `variables` at render time (repeatable)

canvakit render my-dashboard.canvakit.html --context fixtures.json
# → seed `kind: tool` fixtures from a JSON file — each top-level key
#   becomes a flat-id tool resolver that returns the matching value
```

**Example `fixtures.json`:**

```json
{
  "stripe.mrr": { "amount": "42,180", "delta": "4,200" },
  "searchFlights": { "flights": [{ "airline": "AF", "price": "$420" }] }
}
```

With these fixtures in place, a template declaring
`{ kind: tool, ref: stripe.mrr }` renders with the fixture value — no real
Stripe call, no tool registry plumbing. Useful for docs-driven rendering, CI
diff-testing, and `static-site generator` use cases.

### Validate a template

```bash
canvakit validate my-dashboard.canvakit.html
```

Reports:

- frontmatter parse errors and malformed-source warnings
- the `(name, version)` identity tuple (required for gallery publish)
- `refreshEvery` sanity
- each declared data source's kind + ref/path
- for `kind: file` / `kind: query` sources: does the path exist on disk?

Exits non-zero on any hard failure so it plugs into CI.

## Canonical filename

Canvakit templates use a double extension:

- `<name>.canvakit.html` — Mustache-templated HTML (default)
- `<name>.canvakit.md` — Mustache-templated markdown
- `<name>.canvakit.mdx` — MDX-templated (future)

The `.canvakit.` infix is the recommended glob marker. The frontmatter
`template: true` field is a redundant safety check.

## Deferred commands

`add`, `list`, `login`, `publish` land in a later release. For now templates are
loaded from the local filesystem only.

## Links

- **Spec** → [CANVAKIT.md on canvakit.sh](https://canvakit.sh/spec)
- **Playground** → [canvakit.sh/playground](https://canvakit.sh/playground)
- **Gallery** → [canvakit.sh/gallery](https://canvakit.sh/gallery)
- **Library** → [`@canvakit/core`](https://www.npmjs.com/package/@canvakit/core)

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0 future
license: free for any use except offering a competing product or service, and
each version becomes Apache-2.0 two years after its release. Copyright AGENTIK SAS.
