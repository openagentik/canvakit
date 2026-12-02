# canvakit

Templates that declare their own data. A canvakit template is one file: YAML
frontmatter names the data sources (tools, files, queries, static values), the
body is written in a pluggable engine (Mustache by default). `render()`
resolves the sources in parallel, merges them into one context and returns the
body. Export turns it into HTML, PDF, PNG, DOCX or a zip.

Spec, gallery and playground: [canvakit.sh](https://canvakit.sh).

## Packages

| Package | What it is |
| --- | --- |
| `@canvakit/core` | The standard: frontmatter parser, source resolvers, render engine, spec (`CANVAKIT.md`) |
| `@canvakit/export` | One render to HTML, zip, PNG, PDF (headless Chrome over CDP), DOCX, email HTML |
| `@canvakit/designkit` | Bridge to DESIGN.md kits: tokens as `:root` CSS variables, fonts, Tailwind |
| `@designkit-sh/core` | DESIGN.md reference implementation: parse, resolve token references, emit CSS variables, built-in presets |
| `designkit-cli` | `designkit` CLI (`npx designkit-cli add <kit>`): list, add, preview and publish DESIGN.md kits from the designkit.sh registry |
| `@canvakit/agent` | Generate and refine engine: plugins define I/O and a rubric, a critic loop fits the output |
| `@canvakit/plugin-cv` | One-page resume plugin |
| `@canvakit/plugin-slides` | Slide deck plugin |
| `@canvakit/plugin-legal` | Legal document plugin |
| `@canvakit/plugin-template-document` | Declarative document templates with a field schema |
| `@canvakit/showreel` | Scripted product videos: browser capture, scenes, narration, assembly |
| `@canvakit/showreel-agentic` | Showreel scenes rendered by an agent |
| `@canvakit/showreel-replicate` | Showreel renderers backed by Replicate models |
| `@canvakit/cli` | `canvakit` CLI: render, validate, export, MCP server |
| `@canvakit/tool` | canvakit render as an agentproto tool |

`apps/web` is the canvakit.sh site (not published).

## Develop

```bash
pnpm install
pnpm build
pnpm check-types
pnpm test
```

Node 22.18 or later, pnpm 11. A change to a published package needs a
changeset (`pnpm changeset`); see `.changeset/README.md` for the release flow.

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0
future license. Copyright AGENTIK SAS.

- You may use, copy, modify and redistribute canvakit for any purpose except a
  competing use: making it available to others in a commercial product or
  service that substitutes for canvakit or offers substantially the same
  functionality. Internal use, education, research and professional services
  for a licensee are explicitly allowed.
- Each version becomes available under Apache-2.0 two years after its release.
