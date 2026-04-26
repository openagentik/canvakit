import Link from "next/link"

const EXAMPLE = `---
template: true
name: hello
version: 0.1.0
dataSources:
  flights:
    kind: tool
    ref: searchFlights
    params: { origin: LHR, destination: JFK }
  header:
    kind: static
    value: "Welcome back"
---
<h1>{{header}}</h1>
<ul>
  {{#flights.flights}}
    <li>{{airline}} — {{price}}</li>
  {{/flights.flights}}
</ul>`

export default function Home() {
  return (
    <div className="max-w-4xl mx-auto px-6 py-16 space-y-16">
      <section className="space-y-5">
        <p className="text-xs uppercase tracking-widest text-[var(--accent)]">
          v1, alpha
        </p>
        <h1 className="text-5xl font-semibold leading-tight tracking-tight">
          Template + data source,
          <br />
          one declarative file.
        </h1>
        <p className="text-lg text-[var(--muted)] max-w-2xl leading-relaxed">
          Canvakit is the open standard for agent-rendered UIs that update from
          live data without re-emitting HTML. Declare tools, files, queries, or
          static values in YAML frontmatter. Render with Mustache, MDX, or any
          engine that speaks <code>(body, context) =&gt; string</code>.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href="/spec"
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-md bg-[var(--accent)] text-black font-semibold text-sm hover:brightness-110 transition"
          >
            Read the spec →
          </Link>
          <Link
            href="/playground"
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-md border border-[var(--accent)] text-[var(--accent)] font-semibold text-sm hover:bg-[var(--accent)] hover:text-black transition"
          >
            Open playground
          </Link>
          <Link
            href="/gallery"
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-md text-[var(--muted)] text-sm hover:text-white transition"
          >
            Browse gallery
          </Link>
        </div>
        <pre className="mt-6 border border-[var(--border)] rounded-md px-2 py-1.5 text-xs inline-block">
          <code>npm i -g canvakit</code>
        </pre>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-medium">A canvakit template</h2>
        <pre className="border border-[var(--border)] rounded-md p-4 overflow-x-auto text-[0.8rem] leading-relaxed">
          <code>{EXAMPLE}</code>
        </pre>
        <p className="text-[var(--muted)] text-sm leading-relaxed max-w-2xl">
          The template declares its <em>tool dependencies</em>. Any runtime that
          can resolve tool names &mdash; Mastra, MCP clients, Vercel AI SDK, or
          a CI job with fixtures &mdash; can render it. Re-run a tool &rarr;
          re-render the template &rarr; the UI updates. No new HTML emission. No
          new agent turn.
        </p>
      </section>

      <section className="grid md:grid-cols-2 gap-4">
        <Feature
          title="UI + data, one artifact"
          body="One file with YAML frontmatter declares its own bindings. Portable to any runtime. No component library, no JSON tree to maintain."
        />
        <Feature
          title="Tool-first, MCP-aligned"
          body="kind: tool is the primitive. ref resolves flat, namespaced (stripe.*), or MCP (mcp://server/tool). One spec, every runtime."
        />
        <Feature
          title="Designkit inside"
          body="Optional bridge to @agstudio/design-kit — active DESIGN.md auto-injects $design tokens + :root CSS vars. Canvakit core has no designkit coupling."
        />
        <Feature
          title="Client-side rehydration"
          body="Every render embeds its context as safe JSON under <script id='canvas-data'>. Sparklines, animations, hydration — no framework prescribed."
        />
      </section>
    </div>
  )
}

function Feature({ title, body }: { title: string; body: string }) {
  return (
    <div className="border border-[var(--border)] rounded-md p-5 space-y-2">
      <h3 className="font-medium">{title}</h3>
      <p className="text-sm text-[var(--muted)] leading-relaxed">{body}</p>
    </div>
  )
}
