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
 *     cyrillic, vietnamese, …) per family+weight, ordered with `latin` LAST.
 *     This fetcher parses each block's `unicode-range` and inlines the
 *     LATIN-covering block per family+weight (via `coversBasicLatin`) — NOT
 *     the first, which would be cyrillic and leave résumé text falling back
 *     to a system font. Non-Latin glyphs (CJK, Cyrillic, latin-ext beyond
 *     Latin-1, …) still fall back to the family's system fallback.
 *     Follow-up: inline ALL subsets (multiple faces with `unicode-range`).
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
  /** The block's `unicode-range` (empty when the face declares none). */
  unicodeRange: string
}

/**
 * Does a css `unicode-range` value cover U+0041 ("A") — i.e. is this the Latin
 * subset? Google's `css2` returns one `@font-face` per subset (cyrillic-ext,
 * cyrillic, greek, vietnamese, latin-ext, latin) and orders **latin LAST**, so
 * "first block wins" inlines a cyrillic subset that covers almost no résumé
 * text. A face with no declared range is treated as covering (single-subset).
 */
function coversBasicLatin(unicodeRange: string): boolean {
  if (!unicodeRange) return true
  const A = 0x41
  for (const token of unicodeRange.split(",")) {
    const m = token.trim().match(/^U\+([0-9A-Fa-f]+)(?:-([0-9A-Fa-f]+))?$/)
    if (!m || m[1] === undefined) continue
    const lo = parseInt(m[1], 16)
    const hi = m[2] !== undefined ? parseInt(m[2], 16) : lo
    if (A >= lo && A <= hi) return true
  }
  return false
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
    const rangeMatch = block.match(/unicode-range:\s*([^;}]+)/)
    if (!familyMatch || !weightMatch || !urlMatch) continue
    const family = familyMatch[1]
    const url = urlMatch[1]
    const weight = Number(weightMatch[1])
    if (!family || !url || Number.isNaN(weight)) continue
    const unicodeRange = rangeMatch && rangeMatch[1] ? rangeMatch[1].trim() : ""
    out.push({ family, weight, url, unicodeRange })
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
    // Pick ONE block per requested family+weight, preferring the subset that
    // covers basic Latin (Google orders `latin` LAST, so "first wins" would
    // inline a cyrillic subset and the résumé text would fall back to a system
    // font). A Latin-covering block replaces a non-Latin one already chosen.
    const chosen = new Map<string, ParsedFontFaceBlock>()
    for (const block of parseFontFaceBlocks(css)) {
      const key = `${block.family}::${block.weight}`
      if (!requestedKeys.has(key)) continue
      const existing = chosen.get(key)
      if (
        !existing ||
        (!coversBasicLatin(existing.unicodeRange) &&
          coversBasicLatin(block.unicodeRange))
      ) {
        chosen.set(key, block)
      }
    }

    const faces: FetchedFontFace[] = []
    for (const block of chosen.values()) {
      const key = `${block.family}::${block.weight}`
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
