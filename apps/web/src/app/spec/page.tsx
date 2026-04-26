import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { loadSpec } from "@/lib/spec"

// The spec file lives inside the external `@canvakit/core`
// package. Resolving it requires Node's runtime module system, which
// isn't available during Turbopack's prerender pass — render on demand.
export const dynamic = "force-dynamic"

export const metadata = {
  title: "CANVAKIT.md — the spec",
}

export default async function SpecPage() {
  const spec = await loadSpec()
  return (
    <div className="max-w-4xl mx-auto px-6 py-12">
      <div className="mb-6 flex items-center justify-between">
        <p className="text-xs uppercase tracking-widest text-[var(--accent)]">
          CANVAKIT.md
        </p>
        <a
          href="https://github.com/agentik/agentik-studio/blob/main/packages/canvakit/CANVAKIT.md"
          className="text-xs text-[var(--muted)] hover:text-white"
          target="_blank"
          rel="noreferrer"
        >
          source ↗
        </a>
      </div>
      <div className="canvakit-prose">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{spec}</ReactMarkdown>
      </div>
    </div>
  )
}
