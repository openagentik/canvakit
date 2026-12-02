# @canvakit/plugin-slides

The `slides` output-type plugin for `@canvakit/agent`.

A **declarative** plugin (Mustache template + data → multi-page PDF/HTML deck)
that defines its own I/O (template path + data overrides + designkit ref) and
its quality rubric, and taps the shared `@canvakit/agent` refine engine.

## Usage

```ts
import { register } from "@canvakit/plugin-slides"
import { generate } from "@canvakit/agent"

// Register into the shared default registry (call once at startup).
register()

// Generate a slide deck.
const artifact = await generate(
  "slides",
  {
    templatePath: "slides.canvakit.html",
    dataPath: "deck.data.json",
    design: "dk:agentik",
    fonts: "embed",
  },
  { ctx: { cwd: "./fixtures" } }
)
```

## Input

| Field          | Type                          | Description                                         |
| -------------- | ----------------------------- | --------------------------------------------------- |
| `templatePath` | `string`                      | Path to the canvakit slides template                |
| `dataPath`     | `string` (optional)           | Override the template's first file source           |
| `design`       | `string` (optional)           | Designkit ref (`dk:`, or a local `.design.md` path) |
| `fonts`        | `"link" \| "embed" \| "none"` | Font emission strategy                              |
| `variables`    | `Record<string, unknown>`     | Presentational `--var` overrides                    |

## Refine

The plugin exposes a **presentation-only** refine boundary: edits may only
change the design, font mode, or presentational variables — never the slide
content.

## Data format

The template expects a `slides` array source with objects like:

```json
{
  "slides": [
    { "title": "Slide 1", "subtitle": "Optional subtitle" },
    { "type": "content", "title": "Slide 2", "body": "Body text" }
  ]
}
```

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0 future
license: free for any use except offering a competing product or service, and
each version becomes Apache-2.0 two years after its release. Copyright AGENTIK SAS.
