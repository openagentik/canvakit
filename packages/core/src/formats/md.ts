/**
 * Markdown format parser — frontmatter flattened at the top, body
 * exposed under `$body`.
 *
 * Shape: `{ ...frontmatter, $body: string }`. Templates consume
 * frontmatter fields directly (`{{roadmap.title}}`) without the
 * `frontmatter.` prefix — the markdown file effectively *is* its
 * frontmatter, and `$body` is the long-form content.
 *
 * A file with no frontmatter returns `{ $body: <full content> }` so
 * the pattern holds for un-decorated markdown too.
 */

import matter from "gray-matter"

export interface MarkdownDoc {
  $body: string
  [frontmatterKey: string]: unknown
}

export function parseMd(raw: string): MarkdownDoc {
  try {
    const parsed = matter(raw)
    return {
      ...((parsed.data ?? {}) as Record<string, unknown>),
      $body: parsed.content ?? "",
    }
  } catch {
    // Malformed frontmatter — fall back to treating the whole file as
    // body so the template keeps rendering instead of 500ing.
    return { $body: raw }
  }
}
