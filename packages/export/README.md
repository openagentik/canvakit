# @canvakit/export

Turn a [canvakit](https://canvakit.sh) render into a downloadable **artifact** —
HTML, a self-contained HTML **zip**, an LLM-readable **text**, a **PNG**, or a
paginated **PDF** (with cover + TOC + page numbers for documents).

Generation stays in `@canvakit/core` (format-agnostic — it emits an HTML
string). This is the artifact layer on top.

```ts
import { exportCanvas, exportHtml } from "@canvakit/export"

// a template's `medium` picks the format + geometry — no need to restate it
const pdf = await exportCanvas({
  template,
  variables: { title: "Q2 briefing" },
})
// medium: document → { format: "pdf", … } A4 portrait, page-numbered

// or export an already-rendered document explicitly
const zip = await exportHtml(html, { format: "html-zip", name: "report" })
const txt = await exportHtml(html, { format: "text" }) // an llms.txt for the canvas
```

## Formats

| format     | engine                                                          | browser |
| ---------- | --------------------------------------------------------------- | ------- |
| `html`     | utf8 passthrough                                                | no      |
| `html-zip` | crawl `<img>`/`<link>` → fetch → zip (portable offline bundle)  | no      |
| `text`     | HTML → LLM-readable markdown (an `llms.txt` for the canvas)     | no      |
| `png`      | Chrome screenshot                                               | yes     |
| `pdf`      | Chrome print-to-pdf (paginated; obeys the document's print CSS) | yes     |

## Medium — the format + geometry come from the canvas

A canvas's [`medium`](https://canvakit.sh/spec) (`web` · `document` ·
`presentation` · `image`) is a design constraint, so the exporter derives the
default `format` and the page geometry from it (`exportCanvas` reads it from
frontmatter; an explicit `format`/`pageSpec` wins):

| medium          | format     | geometry                       |
| --------------- | ---------- | ------------------------------ |
| `web` (default) | `html-zip` | responsive (no `@page`)        |
| `document`      | `pdf`      | A4 portrait, page-numbered     |
| `presentation`  | `pdf`      | 16:9 landscape slides          |
| `image`         | `png`      | a single fixed-dimension frame |

Geometry compiles to an injected `@page { size; margin }` (+ `@page :first` for
a full-bleed cover), honoured by Chrome via `preferCSSPageSize`.

## Documents — cover + clickable TOC + page numbers

Running header/footer, page numbers, and a Table of Contents whose entries carry
**real page numbers** are not plain CSS — Chrome has no `@page` margin boxes and
no `target-counter`. Two engines deliver them:

- **`cdpChromeRenderer`** — drives Chrome via CDP `Page.printToPDF` with
  `displayHeaderFooter` + header/footer templates (the `pageNumber`/`totalPages`
  spans). A `document` PDF (or `CANVAKIT_RENDERER=cdp`) auto-selects it.
- **`renderDocumentPdf`** — the full bible-grade assembly: render content (CDP,
  numbered) → locate each heading's page (pdfjs) → render the TOC with those
  numbers → merge cover + TOC + content → re-stamp clickable TOC links
  (pdf-lib).

You rarely call `renderDocumentPdf` directly: **`exportHtml` / `exportCanvas`
auto-route to it** when the resolved medium is `document` (or you pass a
`document` option). So a `document` canvas just works — and the `document` knobs
tune it (`pageSpec.header` / `pageSpec.footer` for the running header/footer):

```ts
// medium: document → cover + clickable TOC + page numbers, no restating
const pdf = await exportHtml(html, {
  medium: "document",
  pageSpec: { header: "Confidential", footer: "Acme · Q2 Report" },
  document: { cover: true, coverSubtitle: "Acme · 2026", tocTitle: "Contents" },
})

// or drive the engine directly
import { renderDocumentPdf } from "@canvakit/export"
const { bytes, pages, toc } = await renderDocumentPdf({
  contentHtml,
  coverHtml,
})
```

`document.cover`: `true` builds a branded cover from `name`, a string is used
verbatim, omitted = none (TOC + page numbers still apply). An injected
`renderer` opts out of the assembly (single-pass) — the document engine drives
its own CDP renderer. `renderDocumentPdf` lazy-loads `pdfjs-dist` + `pdf-lib`
(optional deps); the plain `html`/`text`/`png`/single-pass-`pdf` paths never
load them.

## The renderer is configurable — there's no engine to "decide"

The pixel/PDF formats go through a `ChromeRenderer` **port**. You never pick one
engine globally; each deployment configures via env or injection
(`resolveRenderer`, precedence high→low):

1. **Inject** a renderer — `exportHtml(html, { format: "pdf", renderer })`. A
   host that manages its own browser (puppeteer / playwright / a bundled
   chromium) wins outright.
2. **`CANVAKIT_RENDERER`** env — selects a built-in engine. Only `local` ships
   here; any other value means "inject that engine" and is reported loudly.
3. **Local system Chrome** (default) — discovers Chrome/Chromium, or uses
   `CANVAKIT_CHROME` for an explicit binary. Zero dependencies.

### Container recipe (Cloud Run, etc.)

No engine library required — bake a lean chromium binary into the image and
point the env at it:

```dockerfile
# install chrome-headless-shell (or any chromium) in the image, then:
ENV CANVAKIT_CHROME=/usr/bin/chrome-headless-shell
```

Want managed-browser ergonomics instead (auto-download, pooling)? Inject a
puppeteer/playwright renderer — the `ChromeRenderer` interface is just
`toPdf(html, page?)` / `toPng(html, page?)`, a ~15-line adapter.

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0 future
license: free for any use except offering a competing product or service, and
each version becomes Apache-2.0 two years after its release. Copyright AGENTIK SAS.
