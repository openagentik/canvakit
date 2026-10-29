---
name: canvakit
description: >-
  Author, render, and theme Canvakit canvas templates — frontmatter-declared
  data sources bound to a Mustache body that renders HTML, composed with
  imports: and themed via the designkit $design bridge. Covers the render-target
  split (served page vs self-contained artifact/email/export) and the font
  strategy that follows. Use to create, edit, or re-render a canvas.
version: 0.4.0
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

A source resolves to the key under `sources:` — e.g. `{{mrr.current}}` means
"read `current` from the `mrr` source result".

### How query results are shaped (important)

`kind: query` returns an **array of `{ path, data }`**. For markdown files,
`data` is `{ ...frontmatter, $body }` — the frontmatter is spread directly under
`data`, **not** under a separate `frontmatter` key.

```yaml
sources:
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
directly into the source value (no `data` wrapper). The body is exposed twice:
`$body` is the raw markdown text, `$html` is the same body pre-rendered to HTML.

```yaml
sources:
  readme:
    kind: file
    path: README.md
```

```mustache
{{!-- ✅ frontmatter fields are at the top level for kind: file --}}
<h1>{{readme.title}}</h1>

{{!-- ✅ render markdown as real DOM (headings, lists, tables) --}}
<article>{{{readme.$html}}}</article>

{{!-- raw markdown text — use only when you actually want to print it as text --}}
<pre>{{readme.$body}}</pre>
```

The triple mustache `{{{ }}}` is required for `$html` — double `{{ }}` escapes
the HTML and you'll see `&lt;h1&gt;` in the page.

For `kind: query` results, the same `$html` is available on each entry's `data`:
`{{{tasks.data.$html}}}` inside a `{{#tasks}}…{{/tasks}}` loop.

### Format contract — what each file extension binds to

`kind: file` (and each `kind: query` entry's `data`) parses the file by
extension into a uniform shape. Pick the right field for the file you're reading
— using `$html` on a `.txt` or `$body` on a `.json` returns empty.

| Extension           | Parsed shape                                           | Body access                                |
| ------------------- | ------------------------------------------------------ | ------------------------------------------ |
| `.md` / `.markdown` | `{ ...frontmatter, $body, $html }`                     | `{{{x.$html}}}` (or raw via `{{x.$body}}`) |
| `.json`             | Parsed JSON (any shape)                                | drill into fields: `{{x.user.email}}`      |
| `.yaml` / `.yml`    | Parsed YAML (any shape)                                | drill into fields                          |
| `.csv` / `.tsv`     | `{ columns: string[], rows: Record<string,string>[] }` | `{{#x.rows}}{{name}}{{/x.rows}}`           |
| `.html` / `.htm`    | `{ $text: string }`                                    | `{{{x.$text}}}`                            |
| `.txt`              | `{ $text: string }`                                    | `{{x.$text}}` (raw text, not HTML)         |
| (anything else)     | `{ $text: string }`                                    | `{{x.$text}}`                              |

Common mistake: using `{{{x.$html}}}` on a `.txt` file returns empty — `.txt`
has no `$html`. Use `{{x.$text}}` (or `{{{x.$text}}}` if you want the engine to
skip HTML-escaping).

### Graceful empty states — use inverted sections, never blank canvases

A source that fails to resolve (missing file, empty array, null tool result)
renders every reference to it as an empty string. If the body has no fallback
the canvas looks broken. Wrap optional content in a `{{#x}}…{{/x}}` /
`{{^x}}…{{/x}}` pair so the reader sees a real "no data yet" message.

```mustache
{{!-- ✅ explicit empty state when readme is missing --}}
{{#readme.$body}}
  <article>{{{readme.$html}}}</article>
{{/readme.$body}}
{{^readme.$body}}
  <p class="empty">No README.md in this workspace yet.</p>
{{/readme.$body}}

{{!-- ✅ array sources: iterate when present, empty-state when not --}}
{{#tasks.length}}
  <ul>{{#tasks}}<li>{{data.title}}</li>{{/tasks}}</ul>
{{/tasks.length}}
{{^tasks.length}}
  <p class="empty">No tasks found in /tasks.</p>
{{/tasks.length}}
```

The renderCanvas tool surfaces per-source status (`ok` / `missing` / `error`) in
its result — but a clean empty-state in the body is what the human sees.

### Debug hook — always include a hidden `_data` dump while iterating

`_data` is the full pre-rendered context serialised as JSON (script-safe).
Including it in HTML comments costs nothing in production and saves hours when a
binding silently goes empty.

```mustache
<!-- canvakit-debug: full render context. Inspect via View Source. -->
<!--
{{{_data}}}
-->
```

You can also expose it on a hidden `<script>` tag to inspect via DevTools:

```html
<script type="application/json" id="canvakit-debug" hidden>
  {{{_data}}}
</script>
```

When a render comes back empty, open the source and you'll see immediately
whether the source resolved (`"readme": { "title": "...", "$body": "..." }`) or
didn't (no `readme` key at all → missing `sources:` entry).

### Default `<style>` snippet for designkit tokens

The Tailwind bridge auto-injects a theme config that maps `bg-primary` /
`text-ink` etc. onto designkit CSS variables. If you'd rather work in plain CSS,
drop this block at the top of your body — it mirrors the bridge's fallbacks so
the canvas renders cleanly even when no DESIGN.md is active:

```html
<style>
  :root {
    --color-primary: var(--color-primary, #6366f1);
    --color-surface: var(--color-surface, #ffffff);
    --color-surface-muted: var(--color-surface-muted, #f8fafc);
    --color-ink: var(--color-ink, #0f172a);
    --color-ink-muted: var(--color-ink-muted, #64748b);
    --color-accent: var(--color-accent, #ec4899);
    --color-border: var(--color-border, #e2e8f0);
    --font-heading: var(--font-h1-family, ui-sans-serif, system-ui, sans-serif);
    --font-body: var(
      --font-body-md-family,
      ui-sans-serif,
      system-ui,
      sans-serif
    );
    --font-mono: var(
      --font-mono-family,
      ui-monospace,
      SFMono-Regular,
      monospace
    );
    --spacing-md: var(--spacing-md, 1rem);
    --rounded-md: var(--rounded-md, 0.5rem);
    --shadow-md: var(--shadow-md, 0 4px 6px -1px rgb(0 0 0 / 0.1));
  }
</style>
```

When the guild's active DESIGN.md re-themes the canvas, the bridge injects its
`:root` block into `<head>` (just before `</head>`, after any template `<head>`
styles) so it overrides these defaults via the cascade. You don't have to
re-render.

### Rendering tool results — Mustache doesn't auto-stringify

`kind: tool` returns whatever the tool emits — usually an object. Mustache
**does not stringify objects**: writing `{{result}}` for an object value renders
`[object Object]`. Always either drill into specific fields or iterate sections.

```yaml
sources:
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
- ❌ **Literal `{{`, `}}`, `{{{`, `}}}` in JavaScript / CSS / text inside the
  body.** Mustache scans the whole body for these delimiters — it doesn't know
  about JS string context, so `if (s.startsWith('{{{'))` makes the parser hunt
  for a matching `}}}`, never find one, and throw. The render comes back with
  `success: false, error: "engine render failed: …"`. To detect an unfilled
  placeholder, render the source into a sentinel-checked variable instead:

  ```mustache
  {{!-- ❌ explodes Mustache --}}
  <script>if (raw.startsWith('{{{')) showEmpty()</script>

  {{!-- ✅ use the empty-section / inverted-section pattern --}}
  {{#doc.$body}}<article>{{{doc.$html}}}</article>{{/doc.$body}}
  {{^doc.$body}}<p class="empty">No content.</p>{{/doc.$body}}
  ```

  If you really need the literal `{{` to appear in the rendered output (e.g.
  shipping documentation about Mustache), use HTML entities: `&#123;&#123;`.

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
  designkit bridge injects its own `:root` block near the end of `<head>`, which
  overrides same-property `:root` declarations appearing earlier in the
  document. For a local override use inline `style="--color-x: ..."` or a local
  class (as shown above) — those beat `:root` by specificity regardless of
  order.

## Render targets & fonts

Canvakit produces HTML; whether that HTML works depends on WHERE it's served —
this decides your font + asset strategy.

| Target                                                                    | Fonts                                                                  | Relative `url(./x)`                 | External `<link>` / CDN |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------- | ----------------------- |
| **Served page** (guild canvas over HTTP, a website)                       | Google Fonts `<link>` ✅ or local `@font-face url(./fonts/x.woff2)` ✅ | ✅ browser resolves vs the page URL | ✅                      |
| **Self-contained** (artifact, email, `@canvakit/export` pdf/png/html-zip) | must **inline**: `@font-face { src: url(data:font/woff2;base64,…) }`   | ❌ no page URL to resolve against   | ❌ blocked / dropped    |

- A **relative** `url(./fonts/x.woff2)` is resolved by the **browser** against
  the page URL — it only works when the output is _served_.
- Gotcha: under a strict CSP a Google-Fonts `<link>` is silently dropped and
  `document.fonts.check()` still returns `true` (it treats an unknown family as
  a system font). The only reliable signal is **zero registered `@font-face`
  faces** — don't trust `check()`.

### designkit font mode

The designkit bridge takes a `fonts` option: `'link' | 'embed' | 'none'`.

- `'link'` (default) — Google Fonts `<link>`, honouring per-face weights. For
  served pages.
- `'embed'` — reads each `fonts[]` face (a local `woff2`/`woff`/`ttf`/`otf` via
  the fs, or a `data:` href) and inlines an `@font-face` with a `data:` URI
  `src` into the injected `<style>`. Self-contained: no network, CSP-safe,
  survives PDF / email / artifact export. A read failure warns once and skips
  the face — never breaks the render.
- `'none'` — generic families only.

```ts
designkitExtension({ fonts: "embed" }) // self-contained target
designkitExtension({ fonts: "link" }) //  served page (default)
```

The bridge injects its `:root` block (and any `@font-face`) into `<head>` (just
before `</head>`), never after `</html>` — trailing-after-`</html>` content
forces quirks mode and can be dropped by non-browser renderers.

## Paths are relative to the template

Import (`imports:`), `kind: file`, and `kind: query` paths resolve **relative to
the importing template's directory**; a leading `/` is fs-root-relative. A
template at `sections/a.canvakit.html` imports its sibling as
`{ template: b.canvakit.html }` — not a full-from-root path — so templates stay
relocatable. `kind: query` include patterns resolve the same way.

## Companion standards

- **DESIGN.md** — style tokens (colors, typography, spacing). Canvakit consumes
  them via the designkit bridge.
- **MCP** — data sources often resolve to MCP tools. Any installed connector/MCP
  server becomes callable from a canvas.

## Reference

- Package: `@canvakit/core`
- Spec: `packages/canvakit/core/CANVAKIT.md` (authoritative)
- Designkit bridge: `@canvakit/designkit`
- Examples in-repo: `projects/canvakit/apps/web/templates/*.canvakit.html` (also
  bundled in the `canvakit` skill plugin under `skills/canvakit/examples/`)
