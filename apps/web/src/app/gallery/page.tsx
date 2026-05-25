import Link from "next/link"
import { listGallery } from "@/lib/gallery"

export const metadata = {
  title: "Gallery — canvakit.sh",
}

export default async function GalleryPage() {
  const entries = await listGallery()
  return (
    <div className="max-w-4xl mx-auto px-6 py-12 space-y-8">
      <header className="space-y-2">
        <p className="text-xs uppercase tracking-widest text-[var(--accent)]">
          gallery
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          Canvakit templates
        </h1>
        <p className="text-[var(--muted)] max-w-2xl">
          Open-source canvakit templates — copy, fork, or bind to your own tool
          runtime. Each template ships with frontmatter you can inspect + a body
          you can render anywhere canvakit runs.
        </p>
      </header>

      <ul className="space-y-px">
        {entries.map(entry => (
          <li key={entry.slug}>
            <Link
              href={`/templates/${entry.slug}`}
              className="block p-5 border border-[var(--border)] hover:border-[var(--accent)] rounded-md transition-colors"
            >
              <div className="flex items-baseline justify-between mb-2">
                <h2 className="font-medium">
                  {entry.template.frontmatter.name ?? entry.slug}
                </h2>
                <span className="text-xs text-[var(--muted)]">
                  v{entry.template.frontmatter.version ?? "0.0.0"}
                </span>
              </div>
              <p className="text-sm text-[var(--muted)] mb-3 leading-relaxed">
                {entry.template.frontmatter.description ?? "—"}
              </p>
              <div className="flex flex-wrap gap-2 text-xs">
                {Object.entries(entry.template.frontmatter.imports ?? {}).map(
                  ([name]) => (
                    <span
                      key={`import-${name}`}
                      className="px-2 py-0.5 rounded border border-[var(--accent)] text-[var(--accent)]"
                    >
                      ↳ {name}
                    </span>
                  )
                )}
                {Object.entries(entry.template.frontmatter.sources ?? {}).map(
                  ([name, source]) => (
                    <span
                      key={`src-${name}`}
                      className="px-2 py-0.5 rounded border border-[var(--border)] text-[var(--muted)]"
                    >
                      {name}:{source.kind}
                    </span>
                  )
                )}
              </div>
            </Link>
          </li>
        ))}
      </ul>

      {entries.length === 0 ? (
        <p className="text-[var(--muted)]">No templates in the gallery yet.</p>
      ) : null}
    </div>
  )
}
