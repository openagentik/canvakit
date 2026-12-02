# @canvakit/designkit

> Optional designkit (DESIGN.md) bridge for **[canvakit](https://canvakit.sh)**.

Canvakit is the _template + data-source binding_ standard. Designkit (Google
Stitch's [DESIGN.md format](https://github.com/google-labs-code/design.md)) is
the _style_ standard — tokens + atomic components. They're orthogonal by design;
this package is the only seam that wires them together.

## What it does

Plugs in as a canvakit render extension. When an active DESIGN.md is available,
it:

1. Attaches flattened tokens under `$design.*` in the render context. Templates
   can reference `{{$design.colors.primary}}` or `{{#$design}}…{{/$design}}` for
   conditional rendering.
2. Appends a `<style data-design-kit="root">:root { --color-*: …; }</style>`
   block to the rendered body so the CSS vars are available to any `var(--foo)`
   expression in the template body.

Canvakit core has zero designkit dependency. If you don't wire this extension,
canvakit still runs — your templates just won't pick up theming.

## Install

```bash
pnpm add @canvakit/core @canvakit/designkit
```

## Wire it up

```ts
import { render } from "@canvakit/core"
import { designkitExtension } from "@canvakit/designkit"

await render({
  template,
  filesystem,
  extensions: [designkitExtension()],
})
```

## Resolution priority

When the extension runs, it looks for a DESIGN.md in this order (first match
wins):

1. **Workspace pointer** — `_design/active.txt` → `_design/<slug>.md`
2. **Workspace root** — `DESIGN.md` (Stitch drop-in)
3. **Template hint** — `design:` frontmatter field, accepts:
   - `dk:<preset-id>` — a preset shipped with `@designkit-sh/core` (heritage,
     modern-minimal, bold-tech, atelier, neon-grid, classic)
   - any path ending in `.md` — resolved via the canvakit filesystem adapter

The operator's workspace choice overrides the author's hint — an active local
DESIGN.md is intent, not accident. The hint kicks in when a template is rendered
outside a workspace (CLI, gallery, CI).

## Author-friendly pattern

Templates that want to degrade gracefully when no design is wired use `var()`
fallbacks:

```css
body {
  background: var(--color-background, #ffffff);
  color: var(--color-ink, #111);
  font-family: var(--font-body-md-family, ui-sans-serif, system-ui, sans-serif);
}
```

Without the bridge wired, the inline literals render. With it, the `:root` block
the extension appends wins the cascade and the template re-themes.

## API

```ts
import {
  designkitExtension,
  loadActiveDesign,
  type DesignkitExtensionOptions,
} from "@canvakit/designkit"

// Full render pipeline integration
const extension = designkitExtension({
  skipStylePrepend: false, // set true when the caller already emits :root elsewhere
})

// Lower-level — load and return the parsed DESIGN.md tokens
const tokens = await loadActiveDesign(fs, "dk:heritage")
```

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0 future
license: free for any use except offering a competing product or service, and
each version becomes Apache-2.0 two years after its release. Copyright AGENTIK SAS.
