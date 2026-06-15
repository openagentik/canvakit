/**
 * htmlToZip — bundle a rendered HTML document + its referenced assets into a
 * self-contained, portable zip (`index.html` + `assets/…`, references rewritten
 * to the local copies). The point is an artifact that opens offline, with no
 * dependency on a CDN that may resize, move, or expire the images.
 *
 * Scope (v1): crawls `src=`/`href=` attributes (img, link, script, source). It
 * does NOT crawl CSS `url(...)` inside stylesheets — canvakit reports inline
 * their CSS and reference images via `<img>`, which this covers. A reference that
 * can't be fetched is left remote (the export never fails over one dead image).
 */

import JSZip from "jszip"

import type { ExportOptions, FetchedAsset } from "./types.js"

/** Unique referenced asset URLs in `src=`/`href=` attributes (skips data:/anchors). */
export function extractAssetUrls(html: string): string[] {
  const urls = new Set<string>()
  const re = /(?:src|href)\s*=\s*["']([^"']+)["']/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const url = m[1]!.trim()
    if (!url || url.startsWith("data:") || url.startsWith("#")) continue
    urls.add(url)
  }
  return [...urls]
}

/** A short, filesystem-safe basename for an asset URL (keeps a sensible ext). */
function assetName(url: string, index: number): string {
  const path = url.split(/[?#]/)[0] ?? url
  const tail = path.split("/").filter(Boolean).pop() ?? "asset"
  const safe = tail.replace(/[^\w.-]/g, "_").slice(-48) || "asset"
  return `asset-${index}-${safe}`
}

/** Default loader — fetch the asset bytes; null on any failure (leave it remote). */
async function defaultFetchAsset(url: string): Promise<FetchedAsset | null> {
  try {
    const abs = /^https?:\/\//.test(url) ? url : null
    if (!abs) return null // relative refs have no base off-page; skip in v1
    const res = await fetch(abs)
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return { bytes: buf, mime: res.headers.get("content-type") ?? undefined }
  } catch {
    return null
  }
}

/** Replace every quoted occurrence of `from` with `to` (both quote styles). */
function rewriteRef(html: string, from: string, to: string): string {
  return html
    .split(`"${from}"`)
    .join(`"${to}"`)
    .split(`'${from}'`)
    .join(`'${to}'`)
}

/**
 * Bundle `html` + its fetchable assets into a zip buffer. Returns
 * `index.html` (with rewritten references) plus an `assets/` folder.
 */
export async function htmlToZip(
  html: string,
  opts: Pick<ExportOptions, "fetchAsset"> = {}
): Promise<Buffer> {
  const fetchAsset = opts.fetchAsset ?? defaultFetchAsset
  const zip = new JSZip()
  const assets = zip.folder("assets")!

  let rewritten = html
  let i = 0
  for (const url of extractAssetUrls(html)) {
    const got = await fetchAsset(url)
    if (!got) continue // unreachable asset stays a remote reference
    const name = assetName(url, i++)
    assets.file(name, got.bytes)
    rewritten = rewriteRef(rewritten, url, `assets/${name}`)
  }

  zip.file("index.html", rewritten)
  return zip.generateAsync({ type: "nodebuffer" })
}
