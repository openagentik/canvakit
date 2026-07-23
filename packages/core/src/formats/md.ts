/**
 * Markdown format parser — frontmatter flattened at the top, body
 * exposed both as raw markdown (`$body`) and rendered HTML (`$html`).
 *
 * Shape: `{ ...frontmatter, $body: string, $html: string }`. Templates
 * consume frontmatter fields directly (`{{roadmap.title}}`) without the
 * `frontmatter.` prefix; for the long-form content, use `{{{x.$html}}}`
 * (triple mustache, unescaped) to render headings/lists/tables as real
 * DOM, or `{{x.$body}}` to print the raw markdown text.
 *
 * A file with no frontmatter returns `{ $body, $html }` so the pattern
 * holds for un-decorated markdown too.
 */

import matter from "gray-matter"
import { marked } from "marked"
import { resolveWikilinks } from "./wikilinks.js"

marked.setOptions({ gfm: true, breaks: false })

export interface MarkdownDoc {
  $body: string
  $html: string
  [frontmatterKey: string]: unknown
}

/**
 * Render markdown body to HTML. `[[wikilink]]` targets are resolved first (see
 * {@link resolveWikilinks}) so intra-wiki links become same-document anchors or
 * plain text instead of leaking raw `[[…]]` brackets. `$body` keeps the raw
 * markdown; only the rendered `$html` carries the resolved links.
 */
function renderHtml(body: string): string {
  return marked.parse(resolveWikilinks(body), { async: false }) as string
}

export function parseMd(raw: string): MarkdownDoc {
  try {
    const parsed = matter(raw)
    const body = parsed.content ?? ""
    return {
      ...((parsed.data ?? {}) as Record<string, unknown>),
      $body: body,
      $html: renderHtml(body),
    }
  } catch {
    // Malformed frontmatter — fall back to treating the whole file as
    // body so the template keeps rendering instead of 500ing.
    return { $body: raw, $html: renderHtml(raw) }
  }
}
