# @canvakit/export

Turn a [canvakit](https://canvakit.sh) render into a downloadable **artifact** —
HTML, a self-contained HTML **zip**, a **PNG**, or a paginated **PDF**.

Generation stays in `@canvakit/core` (format-agnostic — it emits an HTML
string). This is the artifact layer on top.

```ts
import { exportCanvas, exportHtml } from "@canvakit/export"

// render a template via @canvakit/core, then export
const pdf = await exportCanvas(
  { template, variables: { title: "Q2 briefing" } },
  { format: "pdf" }
)
// → { format, bytes, mime: "application/pdf", filename: "canvas.pdf" }

// or export an already-rendered document
const zip = await exportHtml(html, { format: "html-zip", name: "report" })
```

## Formats

| format     | engine                                                              | needs a browser |
| ---------- | ------------------------------------------------------------------- | --------------- |
| `html`     | utf8 passthrough                                                    | no              |
| `html-zip` | crawl `<img>`/`<link>` → fetch → zip (portable offline bundle)      | no              |
| `png`      | Chrome `--screenshot`                                               | yes             |
| `pdf`      | Chrome `--print-to-pdf` (paginated; obeys the document's print CSS) | yes             |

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
