"use client"

import { useEffect, useRef, useState } from "react"

interface RenderResponse {
  body: string
  statuses: Record<
    string,
    | { status: "ok"; sampleKeys?: string[]; count?: number }
    | { status: "missing"; reason: string }
    | { status: "error"; reason: string }
  >
  warnings: string[]
  error?: string
}

export function Playground({
  initialTemplate,
  initialContext,
  presets,
  initialFiles,
  loadedSlug,
}: {
  initialTemplate: string
  initialContext: string
  presets: ReadonlyArray<{ id: string; name: string }>
  /**
   * Filesystem contents the server seeds into the in-memory FS for
   * this render — every gallery template + any demo data files.
   * Needed so imports + file/query sources resolve against real
   * content without the user having to author fixtures by hand.
   */
  initialFiles?: Record<string, string>
  /** Slug of the pre-loaded template, for the "loaded" banner. */
  loadedSlug?: string | null
}) {
  const [template, setTemplate] = useState(initialTemplate)
  const [context, setContext] = useState(initialContext)
  const [design, setDesign] = useState<string>("")
  const [result, setResult] = useState<RenderResponse | null>(null)
  const [running, setRunning] = useState(false)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current)
    debounce.current = setTimeout(() => {
      void runRender()
    }, 250)
    return () => {
      if (debounce.current) clearTimeout(debounce.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template, context, design])

  async function runRender() {
    setRunning(true)
    let parsedContext: Record<string, unknown> | undefined
    if (context.trim()) {
      try {
        parsedContext = JSON.parse(context)
      } catch (err) {
        setResult({
          body: "",
          statuses: {},
          warnings: [],
          error: `context JSON parse failed: ${
            err instanceof Error ? err.message : String(err)
          }`,
        })
        setRunning(false)
        return
      }
    }
    try {
      const res = await fetch("/api/render", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          template,
          context: parsedContext,
          design: design || undefined,
          files: initialFiles,
        }),
      })
      const json = (await res.json()) as RenderResponse
      setResult(json)
    } catch (err) {
      setResult({
        body: "",
        statuses: {},
        warnings: [],
        error: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--border)] min-h-[calc(100vh-61px)]">
      <div className="bg-[var(--background)] p-4 flex flex-col gap-4 border-r border-[var(--border)]">
        {loadedSlug ? (
          <div className="text-xs text-[var(--muted)] -mb-2">
            Loaded from gallery:{" "}
            <span className="text-[var(--accent)]">{loadedSlug}</span>
          </div>
        ) : null}
        <Pane title="Template" subtitle=".canvakit.html source">
          <textarea
            value={template}
            onChange={e => setTemplate(e.target.value)}
            spellCheck={false}
            className="flex-1 min-h-[50vh] bg-transparent outline-none resize-none font-mono text-sm leading-relaxed"
          />
        </Pane>
        <Pane
          title="Context"
          subtitle="JSON map of tool-ref → value (fixtures for kind: tool)"
        >
          <textarea
            value={context}
            onChange={e => setContext(e.target.value)}
            spellCheck={false}
            className="flex-1 min-h-[20vh] bg-transparent outline-none resize-none font-mono text-sm leading-relaxed"
          />
        </Pane>
      </div>
      <div className="bg-[var(--background)] p-4 flex flex-col gap-4">
        <Pane
          title="Rendered body"
          subtitle={
            running
              ? "rendering…"
              : result?.error
                ? `error: ${result.error}`
                : "live"
          }
        >
          <div className="flex items-center gap-2 text-xs mb-2">
            <label htmlFor="design" className="text-[var(--muted)]">
              Theme (designkit bridge):
            </label>
            <select
              id="design"
              value={design}
              onChange={e => setDesign(e.target.value)}
              className="bg-[var(--background)] border border-[var(--border)] rounded px-2 py-1 text-xs text-white"
            >
              <option value="">none</option>
              {presets.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {design ? (
              <span className="text-[var(--accent)]">
                ↪ <code>@canvakit/designkit</code> injects <code>$design</code>{" "}
                + <code>:root</code> CSS vars
              </span>
            ) : null}
          </div>
          <div className="flex-1 min-h-[50vh] overflow-auto border border-[var(--border)] rounded-sm bg-white text-black">
            {result?.body ? (
              <iframe
                srcDoc={result.body}
                className="w-full h-full min-h-[50vh]"
                sandbox=""
                title="canvakit rendered preview"
              />
            ) : null}
          </div>
        </Pane>
        <Pane title="Sources" subtitle="per-source resolution report">
          <div className="flex-1 min-h-[15vh] text-sm font-mono overflow-auto">
            {result && !result.error ? (
              <StatusList
                statuses={result.statuses}
                warnings={result.warnings}
              />
            ) : result?.error ? (
              <p className="text-red-400">{result.error}</p>
            ) : null}
          </div>
        </Pane>
      </div>
    </div>
  )
}

function StatusList({
  statuses,
  warnings,
}: {
  statuses: RenderResponse["statuses"]
  warnings: string[]
}) {
  return (
    <div className="space-y-2">
      {Object.entries(statuses).map(([name, s]) => (
        <div key={name}>
          <span
            className={
              s.status === "ok"
                ? "text-green-400"
                : s.status === "missing"
                  ? "text-yellow-400"
                  : "text-red-400"
            }
          >
            [{s.status}]
          </span>{" "}
          <span className="text-[var(--muted)]">{name}</span>
          {s.status !== "ok" ? (
            <div className="pl-6 text-[var(--muted)]">{s.reason}</div>
          ) : null}
        </div>
      ))}
      {warnings.length > 0 ? (
        <div className="pt-3 border-t border-[var(--border)] mt-3 space-y-1">
          {warnings.map((w, i) => (
            <p key={i} className="text-yellow-300">
              warn: {w}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function Pane({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-2 flex-1">
      <header className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium">{title}</h2>
        {subtitle ? (
          <span className="text-xs text-[var(--muted)]">{subtitle}</span>
        ) : null}
      </header>
      {children}
    </section>
  )
}
