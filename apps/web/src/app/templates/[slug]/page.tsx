import Link from "next/link"
import { notFound } from "next/navigation"
import { getGalleryEntry, listGallery } from "@/lib/gallery"

export async function generateStaticParams() {
  const entries = await listGallery()
  return entries.map(e => ({ slug: e.slug }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const entry = await getGalleryEntry(slug)
  return {
    title: entry
      ? `${entry.template.frontmatter.name} — canvakit.sh`
      : "Template — canvakit.sh",
    description: entry?.template.frontmatter.description,
  }
}

export default async function TemplateDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const entry = await getGalleryEntry(slug)
  if (!entry) notFound()

  const fm = entry.template.frontmatter
  return (
    <div className="max-w-4xl mx-auto px-6 py-12 space-y-8">
      <Link
        href="/gallery"
        className="text-xs text-[var(--muted)] hover:text-white"
      >
        ← gallery
      </Link>

      <header className="space-y-2">
        <p className="text-xs uppercase tracking-widest text-[var(--accent)]">
          {entry.filename}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          {fm.name}{" "}
          <span className="text-[var(--muted)] font-normal">v{fm.version}</span>
        </h1>
        <p className="text-[var(--muted)] max-w-2xl">{fm.description}</p>
      </header>

      {Object.keys(fm.imports ?? {}).length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm uppercase tracking-widest text-[var(--muted)]">
            imports (composed canvases)
          </h2>
          <ul className="space-y-2">
            {Object.entries(fm.imports ?? {}).map(([name, spec]) => (
              <li
                key={name}
                className="border border-[var(--border)] rounded-md p-3 font-mono text-xs"
              >
                <div>
                  <span className="text-[var(--accent)]">{name}</span>
                  <span className="text-[var(--muted)]"> ← </span>
                  <span>{spec.template}</span>
                </div>
                {spec.variables ? (
                  <pre className="mt-1 text-[var(--muted)] whitespace-pre-wrap">
                    {JSON.stringify(spec.variables, null, 2)}
                  </pre>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-sm uppercase tracking-widest text-[var(--muted)]">
          data sources
        </h2>
        <ul className="space-y-2">
          {Object.entries(fm.dataSources ?? {}).map(([name, source]) => (
            <li
              key={name}
              className="border border-[var(--border)] rounded-md p-3 font-mono text-xs"
            >
              <div>
                <span className="text-[var(--accent)]">{name}</span>
                <span className="text-[var(--muted)]"> : </span>
                <span>{source.kind}</span>
              </div>
              <pre className="mt-1 text-[var(--muted)] whitespace-pre-wrap">
                {JSON.stringify(source, null, 2)}
              </pre>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm uppercase tracking-widest text-[var(--muted)]">
            source
          </h2>
          <Link
            href={`/playground?template=${encodeURIComponent(entry.slug)}`}
            className="text-xs text-[var(--accent)] hover:underline"
          >
            open in playground →
          </Link>
        </div>
        <pre className="border border-[var(--border)] rounded-md p-4 overflow-x-auto text-xs leading-relaxed">
          <code>{entry.raw}</code>
        </pre>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm uppercase tracking-widest text-[var(--muted)]">
          install
        </h2>
        <pre className="border border-[var(--border)] rounded-md px-3 py-2 text-xs inline-block">
          <code>
            curl -L canvakit.sh/api/template/{entry.slug} -o {entry.filename}
          </code>
        </pre>
      </section>
    </div>
  )
}
