import { promises as fs } from "node:fs"
import * as path from "node:path"
import { getBuiltinPresets } from "@agstudio/design-kit/presets"
import { getGalleryEntry, listGallery } from "@/lib/gallery"
import { Playground } from "./playground"

export const metadata = {
  title: "Playground — canvakit.sh",
}

// Render on demand so the designkit preset list + loaded template is
// always live from disk.
export const dynamic = "force-dynamic"

/**
 * Starter template + context — used when `/playground` is opened with
 * no `?template=<slug>` query. Demonstrates the Theme picker + the
 * `var(--foo, fallback)` pattern that lets a template render cleanly
 * both themed and unthemed.
 */
const STARTER_TEMPLATE = `---
template: true
name: themed-flights
version: 0.1.0
dataSources:
  flights:
    kind: tool
    ref: searchFlights
---
<style>
  body {
    margin: 0;
    padding: 2.5rem;
    background: var(--color-background, #ffffff);
    color: var(--color-ink, #111);
    font-family: var(--font-body-md-family, ui-sans-serif, system-ui, sans-serif);
  }
  h1 {
    font-family: var(--font-h1-family, ui-serif, Georgia, serif);
    font-size: var(--font-h1-size, 2.75rem);
    font-weight: var(--font-h1-weight, 700);
    letter-spacing: -0.02em;
    margin: 0 0 0.25rem;
  }
  .muted { color: var(--color-ink-muted, #666); margin: 0; }
  ul { list-style: none; padding: 0; margin: 2rem 0 0; }
  li {
    display: flex; justify-content: space-between;
    padding: 0.75rem 0;
    border-bottom: 1px solid var(--color-border, #eee);
  }
  .price {
    color: var(--color-accent, #0066cc);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
</style>
<h1>Flights LHR → JFK</h1>
<p class="muted">Flip the Theme dropdown — an active <code>DESIGN.md</code> re-themes this template without touching its body.</p>
<ul>
  {{#flights.flights}}
    <li><span>{{airline}}</span><span class="price">{{price}}</span></li>
  {{/flights.flights}}
</ul>
`

/**
 * Default tool fixtures seeded into the Context pane. Covers every
 * tool ref the bundled gallery templates use, so clicking "open in
 * playground" from a detail page produces a rendered preview without
 * the user needing to author a fixture by hand.
 */
const DEFAULT_CONTEXT = `{
  "searchFlights": {
    "flights": [
      { "airline": "AF", "price": "$420" },
      { "airline": "BA", "price": "$455" },
      { "airline": "VS", "price": "$501" },
      { "airline": "DL", "price": "$540" }
    ]
  },
  "stripe.mrr": {
    "amount": "42,180",
    "delta": "4,200",
    "customers": 312,
    "arpu": 135
  }
}
`

/**
 * Every gallery template's raw source, keyed by its path relative to
 * `apps/canvakit/web/templates/`. Seeded into the in-memory filesystem
 * on the server so composed templates (imports, file sources pointing
 * at widgets) resolve without the user having to author fixtures.
 */
async function loadGalleryFiles(): Promise<Record<string, string>> {
  const entries = await listGallery()
  const files: Record<string, string> = {}
  for (const entry of entries) {
    files[entry.filename] = entry.raw
  }
  // A couple of non-template files the gallery references (pricing CSV,
  // briefings). Optional — ignored if not present on disk.
  const extraPaths = ["data/plans.csv", "briefings/current.md"]
  for (const rel of extraPaths) {
    try {
      const content = await fs.readFile(
        path.join(process.cwd(), "templates", rel),
        "utf-8"
      )
      files[rel] = content
    } catch {
      // not all demo data shipped — quietly skip.
    }
  }
  return files
}

export default async function PlaygroundPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>
}) {
  const { template: slug } = await searchParams
  const [files, presets, requested] = await Promise.all([
    loadGalleryFiles(),
    Promise.resolve(getBuiltinPresets().map(p => ({ id: p.id, name: p.name }))),
    slug ? getGalleryEntry(slug) : Promise.resolve(null),
  ])

  return (
    <Playground
      initialTemplate={requested?.raw ?? STARTER_TEMPLATE}
      initialContext={DEFAULT_CONTEXT}
      presets={presets}
      initialFiles={files}
      loadedSlug={requested?.slug ?? null}
    />
  )
}
