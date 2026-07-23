/**
 * Wikilink safety net — AIP-10 knowledge wikis link intra-wiki pages with the
 * `[[slug]]` / `[[slug|label]]` convention. `marked` doesn't know that
 * convention, so left alone it leaks the raw `[[…]]` text into the rendered
 * output. `resolveWikilinks` rewrites every occurrence BEFORE markdown parsing:
 *
 *   - `[[slug]]` (or `[[slug|label]]`) whose slug resolves to a heading or an
 *     explicit anchor IN THE SAME DOCUMENT → an internal markdown link
 *     (`[label](#slug)`), which `marked` renders as a real cross-reference.
 *   - otherwise → the human-readable de-slugified label as PLAIN text. The wiki
 *     target isn't part of this standalone document, so a dangling link would
 *     be meaningless — we keep the words and drop the link (never the brackets).
 *
 * Generic: every canvakit markdown document benefits, not just the vertical
 * bibles this was written for. Kept small and dependency-free on purpose.
 */

/** `[[target]]` or `[[target|label]]` — target/label may not contain `[`, `]` or `|`. */
const WIKILINK = /\[\[([^\][|]+?)(?:\|([^\][]+?))?\]\]/g

/**
 * Slugify text into an anchor id. Mirrors the heading slugger the report
 * renderer uses (lowercase · non-alphanumerics → `-` · trimmed · capped at 60)
 * so a wikilink to a heading resolves to the id that heading will actually get.
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
}

/** De-slug a target into readable words: `incident-report` → `incident report`. */
function deslug(target: string): string {
  return target.trim().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim()
}

/**
 * Collect the anchor slugs a markdown document exposes: every ATX heading's
 * derived slug (plus any explicit `{#custom-id}` on it) and every explicit
 * `<a id="…">` / `<a name="…">` anchor. Used to decide which wikilinks can
 * become internal links.
 */
export function collectAnchorSlugs(markdown: string): Set<string> {
  const slugs = new Set<string>()
  for (const m of markdown.matchAll(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm)) {
    const raw = m[1]
    if (!raw) continue
    const attr = raw.match(/\{#([A-Za-z0-9_-]+)\}\s*$/)
    if (attr?.[1]) slugs.add(attr[1].toLowerCase())
    const s = slugify(raw.replace(/\{#[A-Za-z0-9_-]+\}\s*$/, ""))
    if (s) slugs.add(s)
  }
  for (const m of markdown.matchAll(
    /<a\b[^>]*?\b(?:id|name)=["']([^"']+)["']/gi
  )) {
    if (m[1]) slugs.add(m[1].toLowerCase())
  }
  return slugs
}

export interface ResolveWikilinksOptions {
  /**
   * Extra anchor slugs known to exist in the final document (e.g. chapter
   * anchors a report assembler injects). Merged with the slugs discovered in
   * `markdown` itself.
   */
  extraSlugs?: Iterable<string>
}

/**
 * Rewrite every `[[wikilink]]` in `markdown`. Internal (same-document) targets
 * become `[label](#slug)` links; everything else degrades to its plain
 * de-slugified label. Idempotent-safe: text with no `[[…]]` is returned as-is.
 */
export function resolveWikilinks(
  markdown: string,
  opts: ResolveWikilinksOptions = {}
): string {
  if (!markdown.includes("[[")) return markdown
  const anchors = collectAnchorSlugs(markdown)
  for (const s of opts.extraSlugs ?? []) anchors.add(String(s).toLowerCase())
  return markdown.replace(
    WIKILINK,
    (_whole, rawTarget: string, rawLabel?: string): string => {
      const slug = slugify(rawTarget)
      const label = (rawLabel ?? "").trim() || deslug(rawTarget)
      return slug && anchors.has(slug) ? `[${label}](#${slug})` : label
    }
  )
}
