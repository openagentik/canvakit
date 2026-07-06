/**
 * `fitToPages` — deterministic page-fit for paginated (pdf) plugins.
 *
 * The vision critic (`critic-vision`) judges a render's QUALITY from a PNG, but
 * a PNG can't reliably reveal PAGE COUNT (a viewport shot clips; a full-height
 * shot has no page break). Page count is a property of the PDF, so fitting a
 * document to N pages is a deterministic measure-and-shrink loop, not an LLM
 * judgement: render → count pages → nudge a numeric density/zoom variable down
 * → re-render, until it fits (or a floor is hit).
 *
 * Generic over any plugin whose input carries a `variables` map with a
 * scalar zoom knob (the cv one-pager's `density`); the plugin's template must
 * honour that variable. Returns the fitted artifact plus the trace.
 */

import type { PluginSourceRegistry } from "./registry.js"
import { defaultRegistry } from "./registry.js"
import type { Artifact, PluginContext } from "./types.js"
import { generate } from "./generate.js"

export interface FitToPagesOptions {
  registry?: PluginSourceRegistry
  ctx?: PluginContext
  /** Max pages the artifact may span. Default 1. */
  maxPages?: number
  /** Name of the numeric zoom/density variable to shrink (under `variables`). Default "density". */
  densityVar?: string
  /** Lowest density to try before giving up. Default 0.75. */
  minDensity?: number
  /** Density decrement per round. Default 0.03. */
  step?: number
}

export interface FitToPagesResult {
  artifact: Artifact
  /** Final density applied (1 = untouched). */
  density: number
  /** Page count of the returned artifact. */
  pages: number
  /** `true` when the artifact fits `maxPages`. */
  fitted: boolean
  /** One entry per render attempt: the density tried and the pages it produced. */
  rounds: { density: number; pages: number }[]
}

/** Count PDF pages by its page objects (`/Type /Page`, not `/Pages`). */
export function pdfPageCount(bytes: Buffer): number {
  const s = bytes.toString("latin1")
  const m = s.match(/\/Type\s*\/Page[^s]/g)
  return m ? m.length : 0
}

function withDensity(
  input: Record<string, unknown>,
  densityVar: string,
  density: number
): Record<string, unknown> {
  const vars =
    input.variables && typeof input.variables === "object"
      ? (input.variables as Record<string, unknown>)
      : {}
  return { ...input, variables: { ...vars, [densityVar]: String(density) } }
}

/**
 * Render `input` and shrink its density until the artifact fits `maxPages`
 * (default 1) or `minDensity` is reached. Only meaningful for `pdf` output;
 * for other formats it renders once and returns (page-count is a PDF notion).
 */
export async function fitToPages(
  type: string,
  input: Record<string, unknown>,
  opts: FitToPagesOptions = {}
): Promise<FitToPagesResult> {
  const registry = opts.registry ?? defaultRegistry
  const ctx = opts.ctx ?? {}
  const maxPages = opts.maxPages ?? 1
  const densityVar = opts.densityVar ?? "density"
  const minDensity = opts.minDensity ?? 0.75
  const step = opts.step ?? 0.03

  const rounds: { density: number; pages: number }[] = []
  let density = 1
  let artifact = await generate(type, withDensity(input, densityVar, density), { registry, ctx })

  // Non-paginated output: nothing to fit.
  if (artifact.format !== "pdf") {
    return { artifact, density, pages: 0, fitted: true, rounds }
  }

  let pages = pdfPageCount(artifact.bytes)
  rounds.push({ density, pages })

  while (pages > maxPages && density - step >= minDensity) {
    density = Math.round((density - step) * 100) / 100
    artifact = await generate(type, withDensity(input, densityVar, density), { registry, ctx })
    pages = pdfPageCount(artifact.bytes)
    rounds.push({ density, pages })
  }

  // `fitted` requires a REAL page count in range — pages===0 means the counter
  // found no page objects (renderer output the regex can't read), which must
  // NOT be reported as a perfectly-fitted zero-page document.
  return { artifact, density, pages, fitted: pages >= 1 && pages <= maxPages, rounds }
}
