---
name: canvakit
description:
  Author Canvakit canvas templates — frontmatter-declared data sources bound to
  a Mustache body that renders HTML. Use when an operator needs to create, edit,
  or re-render a canvas in the guild workspace.
version: 0.1.0
tags:
  - canvas
  - canvakit
  - mustache
  - templates
  - design-md
categories:
  - development
  - design
featured: true
---

# Canvakit

Canvakit is Agentik's **template + data-source standard** for canvases. A
canvakit template is a single `*.canvakit.html` file with two parts:

1. **YAML frontmatter** — declares identity, data sources (`kind: tool`,
   `kind: file`, `kind: static`), and variables.
2. **Mustache body** — plain HTML with `{{placeholders}}` that resolve against
   the merged source data.

The runtime (`@canvakit/core`) fans the sources out in parallel, merges results
into the render context, and emits the body. Canvases live in
`canvases/*.canvakit.html` in the guild workspace; `canvases/_templates/*` holds
reusable ones.

## When to use this skill

- **Create a canvas**: drop a new `*.canvakit.html` file under `canvases/` with
  frontmatter + body.
- **Bind live data**: declare a `sources:` block so the canvas re-renders when
  an operator re-runs it (no re-authoring HTML on every turn).
- **Theme with designkit**: use `$design.tokens` / CSS variables from the active
  DESIGN.md (the runtime auto-attaches them via the `@canvakit/designkit`
  bridge).

## File layout

```
<name>.canvakit.html            ← canonical filename (double extension)
```

- Glob: `find . -name '*.canvakit.*'`
- Frontmatter `template: true` is a redundant safety check — tooling also
  resolves by filename.

## Frontmatter schema

```yaml
---
template: true # required marker
name: q2-dashboard # required, slug-safe
version: 0.1.0 # required, semver
description: Q2 MRR + cash runway
author: "@alex" # optional
engine: mustache # optional; default mustache

# ── Data sources (resolved in parallel) ──
sources:
  mrr:
    kind: tool
    tool: analytics.mrr_monthly
    input: { months: 12 }
  runway:
    kind: tool
    tool: finance.cash_runway
  seed:
    kind: static
    value: { currency: "USD" }

# ── Variables (typed inputs the caller passes at render time) ──
variables:
  period:
    type: string
    default: "last-30d"
---
```

### Source kinds

| kind     | purpose                                             | required fields            |
| -------- | --------------------------------------------------- | -------------------------- |
| `tool`   | call an MCP / Mastra tool, merge JSON               | `ref`, optional `params`   |
| `file`   | read a single workspace file into context           | `path`                     |
| `static` | inline literal (good for defaults / mocks)          | `value`                    |
| `query`  | glob + frontmatter filter over many workspace files | `include`, `where`, `sort` |

A source resolves to the key under `dataSources:` — e.g. `{{mrr.current}}` means
"read `current` from the `mrr` source result".

### How query results are shaped (important)

`kind: query` returns an **array of `{ path, data }`**. For markdown files,
`data` is `{ ...frontmatter, $body }` — the frontmatter is spread directly under
`data`, **not** under a separate `frontmatter` key.

```yaml
dataSources:
  tasks:
    kind: query
    include: tasks/**/*.md
    where: { status: active }
```

Render context:

```js
{
  tasks: [
    {
      path: "tasks/foo.md",
      data: { title: "Foo", status: "active", $body: "…" },
    },
    {
      path: "tasks/bar.md",
      data: { title: "Bar", status: "active", $body: "…" },
    },
  ]
}
```

Mustache access — use `data.<field>`:

```mustache
{{!-- ✅ correct --}}
{{#tasks}}
  <li>{{data.title}} — {{data.status}}</li>
{{/tasks}}

{{!-- ✅ also correct: enter the data context --}}
{{#tasks}}
  {{#data}}
    <li>{{title}} — {{status}}</li>
  {{/data}}
{{/tasks}}

{{!-- ❌ wrong — there's no `frontmatter` key in query results --}}
{{#tasks}}
  <li>{{frontmatter.title}}</li>
{{/tasks}}
```

For `kind: file` reading a single markdown, the parsed frontmatter is spread
directly into the source value (no `data` wrapper):

```yaml
dataSources:
  readme:
    kind: file
    path: README.md
```

```mustache
{{!-- ✅ frontmatter fields are at the top level for kind: file --}}
<h1>{{readme.title}}</h1>
<article>{{readme.$body}}</article>
```

### Rendering tool results — Mustache doesn't auto-stringify

`kind: tool` returns whatever the tool emits — usually an object. Mustache
**does not stringify objects**: writing `{{result}}` for an object value renders
`[object Object]`. Always either drill into specific fields or iterate sections.

```yaml
dataSources:
  query:
    kind: tool
    ref: supabase.execute_sql
    params: { sql: "select count(*) from users" }
```

```mustache
{{!-- ❌ wrong — renders "[object Object]" --}}
<pre>{{query}}</pre>

{{!-- ✅ access specific fields --}}
<p>{{query.rowCount}} rows</p>
{{#query.rows}}
  <li>{{name}} — {{email}}</li>
{{/query.rows}}

{{!-- ✅ when the shape is unknown/dynamic, dump the whole context as JSON --}}
{{!-- `_data` is canvakit's pre-serialized JSON of the full render context --}}
<pre>{{{_data}}}</pre>

{{!-- ✅ if you want JUST `query` as JSON, nest a script with _data --}}
<script id="query-json" type="application/json">{{{_data}}}</script>
<script>
  const ctx = JSON.parse(document.getElementById("query-json").textContent)
  document.body.appendChild(document.createTextNode(JSON.stringify(ctx.query, null, 2)))
</script>
```

For tool calls that REQUIRE params (e.g. `play_turn({ choice: "opt1" })`),
declare them in `params:` — the tool errors back with `isError: true` when
params are missing, and the canvakit per-source status becomes `error` so the
agent can debug from the result rather than silent empty output.

## Forcing a specific design per render

By default, the active design is whatever the workspace selects
(`_design/active.txt`). Two ways to force a different design without touching
the workspace's active kit:

**(1) Per-template — `forceDesign:` frontmatter:**

```yaml
---
template: true
name: neon-promo
forceDesign: dk:neon-grid # this template ALWAYS renders in neon
---
```

**(2) Per-render — `designOverride` parameter on `renderCanvas`:**

```ts
renderCanvas({
  templatePath: "dashboard",
  instanceSlug: "dashboard-neon",
  designOverride: "dk:neon-grid", // one-off render in neon
})
```

Resolution priority (highest first): `designOverride` > `forceDesign`

> workspace `active.txt` > workspace `DESIGN.md` > frontmatter `design:`
> (fallback hint).

### Design ref schemes

Refs are scheme-prefixed strings dispatched through `DesignSourceRegistry`:

| Ref shape     | Resolves to                                                     |
| ------------- | --------------------------------------------------------------- |
| `dk:<preset>` | Built-in preset from `@agstudio/design-kit/presets`             |
| `ws:<path>`   | Workspace fs file (e.g. `ws:DESIGN.md`, `ws:_design/foo.md`)    |
| `kit:<slug>`  | Sugar for `ws:_design/<slug>.md` (the canonical guild kit path) |
| `<path>.md`   | Back-compat: bare `.md` path treated as `ws:`                   |

Apps may register custom schemes (`db:`, `npm:`, `https:`, `tailwind-theme:`)
via `DesignSourceRegistry.register(...)` — they become usable in any of the
above contexts.

### `design:` vs `forceDesign:`

Both fields accept the same scheme refs. Difference is priority:

- **`design:`** is the _fallback hint_ — used only when the workspace has no
  active design. Operator-set workspace selection always wins.
- **`forceDesign:`** _overrides_ the workspace selection. Use when a template
  must render against a specific design regardless of operator state ("this is a
  neon-grid promo template").

If a template author isn't sure, `design:` is the polite default — respects the
workspace; falls back to the author's preference.

## Body (Mustache)

Standard Mustache semantics — no custom helpers in v1.

```html
<!-- q2-dashboard.canvakit.html body -->
<article class="dk-component-card">
  <h1>MRR ({{seed.currency}}) — {{period}}</h1>
  <p class="metric">{{mrr.current}}</p>
  <ul>
    {{#mrr.months}}
    <li>{{month}}: {{value}}</li>
    {{/mrr.months}}
  </ul>
  <footer>Runway: {{runway.months}} months</footer>
</article>
```

### `$design` — designkit tokens

When the guild has an active DESIGN.md, the runtime attaches `$design`:

- `{{$design.colors.accent}}`
- `{{$design.typography.h1.family}}`
- `{{$design.spacing.lg}}`

Plus CSS custom properties (`var(--color-accent)` etc.) — prefer those in
`style="…"` attributes so the canvas re-themes when the kit changes without a
re-render.

## Creating a canvas end-to-end

1. **Pick a slug + version.** E.g. `mrr-dashboard` / `0.1.0`.
2. **Write frontmatter.** List every tool you'll call as a source. Missing
   declarations won't resolve — the body silently renders empty.
3. **Draft the body** using `{{source.key}}` references. Use designkit classes
   (`dk-section`, `dk-card`) to inherit the active theme.
4. **Save** under `canvases/<slug>.canvakit.html`. The guild's canvases page
   picks it up automatically.
5. **Render** via the "Canvas" page or the
   `POST /guilds/{id}/canvases/{slug}/render` API. Re-render on demand — the
   body never changes, only the resolved sources do.

## Anti-patterns

- ❌ Hard-coded data in the body. Use a source (even `static`) so agents can
  replace the values later.
- ❌ Emitting the whole HTML in a chat turn. Use a canvas + template so updates
  are cheap.
- ❌ Skipping `template: true`. Tooling rejects the file.
- ❌ Using `{{!comments}}` for structure — Mustache comments are removed at
  render time; documentation goes in `description`.

## Designkit integration

`@canvakit/designkit` is loaded automatically by the Guilde canvas service. It
injects:

- `$design` context with the active kit's parsed tokens
- `:root { --color-* ... }` so inline `style=""` references work

Authors don't import anything — just reference `$design.*` or CSS vars and it
flows.

## Styling: CSS vars + Tailwind utilities

The canvas render pipeline ships **two layered styling systems** that both
resolve to the active DESIGN.md tokens:

### 1. CSS variables (always available)

Reference designkit tokens directly as `var(--…)`. Works in inline styles,
`<style>` blocks, anywhere CSS goes. Format: `--color-<name>`,
`--font-<key>-family`, `--spacing-<key>`, `--rounded-<key>`, `--shadow-<key>`.

```html
<div style="background: var(--color-surface); padding: var(--spacing-md);">
  <h1 style="color: var(--color-primary); font-family: var(--font-h1-family);">
    Hello
  </h1>
</div>
```

### 2. Tailwind utilities (preferred for new templates)

The canvas pipeline also injects the Tailwind v3 CDN + a theme config that maps
named utilities onto those same CSS vars. Authors get the brevity of Tailwind
classes with automatic re-theming when DESIGN.md changes.

Mapped utilities (fall back to sensible defaults when no design is active):

| Class                                   | Resolves to                           |
| --------------------------------------- | ------------------------------------- |
| `bg-primary`                            | `var(--color-primary, #6366f1)`       |
| `bg-surface`                            | `var(--color-surface, #ffffff)`       |
| `bg-surface-muted`                      | `var(--color-surface-muted, #f8fafc)` |
| `text-ink`                              | `var(--color-ink, #0f172a)`           |
| `text-ink-muted`                        | `var(--color-ink-muted, #64748b)`     |
| `text-accent`                           | `var(--color-accent, #ec4899)`        |
| `border-border`                         | `var(--color-border, #e2e8f0)`        |
| `text-success` / `-warning` / `-danger` | semantic states                       |
| `font-heading`                          | `var(--font-h1-family, ui-sans)`      |
| `font-body`                             | `var(--font-body-md-family, ui-sans)` |
| `font-mono`                             | `var(--font-mono-family, ui-mono)`    |
| `p-xs` … `p-2xl`                        | `var(--spacing-{key})`                |
| `rounded-sm` … `-xl`                    | `var(--rounded-{key})`                |
| `shadow-sm` / `-md` / `-lg`             | `var(--shadow-{key})`                 |

```html
<div class="rounded-lg border border-border bg-surface p-md">
  <h1 class="font-heading text-primary">Hello</h1>
  <p class="text-ink-muted font-body">Brand-aware copy.</p>
</div>
```

### When to use which

- **Tailwind classes** — default for layout, color, spacing, typography. Terser,
  easier to read, easier to refactor.
- **Tailwind arbitrary value `class="text-[var(--color-foo)]"`** — for designkit
  tokens not in the default Tailwind theme map (custom kit tokens,
  project-specific vars). Same re-theming behaviour.
- **Inline `style="..."`** — for one-off properties Tailwind doesn't cover
  cleanly (CSS variables in `--font-h1-weight`, exotic CSS like
  `letter-spacing`, complex transforms).
- **Mix freely** — they compose without conflict; inline `style` always wins
  over a class via CSS specificity.

### Local re-scoping

Override a token for a subtree without editing the active DESIGN.md:

```html
<section
  class="my-promo"
  style="--color-primary: #ff0066; --color-surface: #fff5f0;"
>
  <h2 class="text-primary">Special section</h2>
  <p class="bg-surface">…</p>
</section>
```

The CSS cascade resolves `var(--color-primary)` (used by `text-primary` and any
descendant `var()` reference) from the closest ancestor that sets it.

### Anti-patterns

- ❌ `<link rel="stylesheet">` to your own Tailwind build — the bridge already
  loads the CDN, double-loading bloats the canvas.
- ❌ Hard-coding hex colors in classes (`bg-[#6366f1]`) — defeats the
  re-theming. Use the named utility or the var.
- ❌ Re-declaring `:root { --color-*: ... }` inside the template body — the
  designkit bridge appends its own `:root` block at the end of body, so yours
  loses the cascade. Override per-element with inline `style="--color-x: ..."`
  or via a local class as shown above.

## Companion standards

- **DESIGN.md** — style tokens (colors, typography, spacing). Canvakit consumes
  them via the designkit bridge.
- **MCP** — data sources often resolve to MCP tools. Any installed connector/MCP
  server becomes callable from a canvas.

## Reference

- Package: `@canvakit/core`
- Spec: `packages/canvakit/core/CANVAKIT.md` (authoritative)
- Designkit bridge: `@canvakit/designkit`
- Examples in-repo: `apps/canvakit/web/templates/*.canvakit.html`
