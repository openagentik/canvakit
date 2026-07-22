/**
 * `defaultGoogleFontsFetcher` — a real-network implementation of
 * `FetchFontFaces` (see `context-extension.ts`).
 *
 * NOT wired into `designkitExtension` by default. It's an explicit opt-in a
 * caller injects via `DesignkitExtensionOptions.fetchFontFaces` when it
 * wants `embed` mode to be truly self-contained for declared-only families
 * too (no file-backed `artifact.fonts[]` entry) — mirroring how the real
 * vision critic is only wired in when `ANTHROPIC_API_KEY` is set. Without
 * this (or an equivalent custom fetcher), `render()` never calls `fetch()`.
 *
 * Fetches the requested family+weight set from Google Fonts' `css2` API
 * (via `buildGoogleFontsUrl`), parses the returned CSS for each face's
 * `src: url(...) format('woff2')`, downloads those bytes, and returns them
 * base64-encoded for inline `@font-face` embedding — reusing the same
 * `FetchedFontFace` shape `buildEmbeddedFontFaces`'s fs-read path produces.
 *
 * v1 scope — documented limitations:
 *   - **Latin subset only.** Google's `css2` response emits one
 *     `@font-face` block per `unicode-range` subset (latin, latin-ext,
 *     cyrillic, vietnamese, …) per family+weight; this fetcher takes the
 *     FIRST block per family+weight (in practice, `latin`) and ignores the
 *     rest. Non-Latin glyphs (CJK, Cyrillic, …) in the rendered content
 *     would fall back to the family's system fallback, not the fetched
 *     face. Follow-up: parse `unicode-range` and pick/merge subsets by what
 *     the content actually needs.
 *   - **User-Agent spoofing required.** The `css2` endpoint serves a
 *     DIFFERENT font container per `User-Agent` — a bare fetch would be
 *     served legacy TTF/EOT, not woff2. This fetcher sends a hardcoded
 *     modern-browser UA to get woff2. Fragile: if Google changes its
 *     sniffing, parsing silently yields nothing (the parser only
 *     understands `format('woff2')`), which just degrades to the caller's
 *     `<link>` fallback — never a hard failure.
 *   - No retry/timeout tuning beyond `fetch`'s own defaults. A
 *     slow/unreachable network resolves to `null`/a partial result, which
 *     `FetchFontFaces`'s contract already treats as "fall back to `<link>`
 *     for what's missing."
 *
 * Caching: `defaultGoogleFontsFetcher()` returns a CLOSURE holding its own
 * `Map` caches (css2 response text + downloaded font bytes), keyed by URL /
 * `family::weight` — deliberately NOT module-global state, so each call
 * site gets an isolated cache. Inject ONE instance across a whole
 * `generate`/`refine`/`fitToPages` run (which can re-render the same
 * document 5–13+ times with an unchanged font set) to dedupe network calls
 * automatically; a fresh `defaultGoogleFontsFetcher()` call starts cold.
 */

import {
  buildGoogleFontsUrl,
  bytesToBase64,
  type FamilyRequest,
  type FetchedFontFace,
  type FetchFontFaces,
} from "./context-extension.js"

const MODERN_BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

interface ParsedFontFaceBlock {
  family: string
  weight: number
  url: string
}

/** Extract `{family, weight, url}` from each `@font-face { … }` block in a
 *  Google Fonts `css2` response — only blocks whose `src` includes a
 *  `format('woff2')` url are considered (v1 scope: woff2 only). */
function parseFontFaceBlocks(css: string): ParsedFontFaceBlock[] {
  const out: ParsedFontFaceBlock[] = []
  const blockRe = /@font-face\s*\{([^}]*)\}/g
  let match: RegExpExecArray | null
  while ((match = blockRe.exec(css)) !== null) {
    const block = match[1] ?? ""
    const familyMatch = block.match(/font-family:\s*'([^']+)'/)
    const weightMatch = block.match(/font-weight:\s*(\d+)/)
    const urlMatch = block.match(/src:\s*url\(([^)]+)\)\s*format\('woff2'\)/)
    if (!familyMatch || !weightMatch || !urlMatch) continue
    const family = familyMatch[1]
    const url = urlMatch[1]
    const weight = Number(weightMatch[1])
    if (!family || !url || Number.isNaN(weight)) continue
    out.push({ family, weight, url })
  }
  return out
}

/** Build a fresh `FetchFontFaces` capability with its own isolated cache. */
export function defaultGoogleFontsFetcher(): FetchFontFaces {
  const cssCache = new Map<string, string>()
  const bytesCache = new Map<string, Uint8Array>()

  return async function fetchFontFaces(
    requests: FamilyRequest[]
  ): Promise<FetchedFontFace[] | null> {
    const url = buildGoogleFontsUrl(requests)
    if (!url) return null

    let css = cssCache.get(url)
    if (css === undefined) {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": MODERN_BROWSER_USER_AGENT },
        })
        if (!res.ok) {
          console.warn(
            `[canvakit-designkit] defaultGoogleFontsFetcher: css2 request failed (${res.status}) for ${url}`
          )
          return null
        }
        css = await res.text()
        cssCache.set(url, css)
      } catch (err) {
        console.warn(
          `[canvakit-designkit] defaultGoogleFontsFetcher: css2 fetch threw: ${
            err instanceof Error ? err.message : String(err)
          }`
        )
        return null
      }
    }

    const requestedKeys = new Set(
      requests.flatMap(r => r.weights.map(w => `${r.family}::${w}`))
    )
    const seen = new Set<string>()
    const faces: FetchedFontFace[] = []

    for (const block of parseFontFaceBlocks(css)) {
      const key = `${block.family}::${block.weight}`
      // Google may echo a broader set than requested; only the requested
      // family+weight pairs get inlined.
      if (!requestedKeys.has(key)) continue
      // First subset block per family+weight wins (v1: Latin-first
      // heuristic — see the module doc comment).
      if (seen.has(key)) continue
      seen.add(key)

      let bytes = bytesCache.get(key)
      if (!bytes) {
        try {
          const fontRes = await fetch(block.url)
          if (!fontRes.ok) continue
          bytes = new Uint8Array(await fontRes.arrayBuffer())
          bytesCache.set(key, bytes)
        } catch {
          continue
        }
      }
      faces.push({
        family: block.family,
        weight: block.weight,
        format: "woff2",
        base64: bytesToBase64(bytes),
      })
    }

    return faces
  }
}
