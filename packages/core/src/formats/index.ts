/**
 * Format dispatcher — route a file to the right parser by extension,
 * normalize the output to a uniform shape so `file` and `query` can
 * treat mixed-format result sets identically.
 *
 * Shape contract (also documented in `CANVAKIT.md §Format contract`):
 *   .json                     → parsed JSON (any shape)
 *   .yaml / .yml              → parsed YAML (any shape)
 *   .csv / .tsv               → { columns, rows }
 *   .md / .markdown           → { ...frontmatter, $body }
 *   .html / .htm / .txt       → { $text }
 *   (anything else)           → { $text }
 *
 * Failures degrade to null so a single bad file doesn't nuke the
 * render — callers surface the status in their per-source report.
 */

import { parseCsv, parseTsv, type CsvDoc } from "./csv.js"
import { parseJson } from "./json.js"
import { parseMd, type MarkdownDoc } from "./md.js"
import { parseText, type TextDoc } from "./text.js"
import { parseYaml } from "./yaml.js"

export type ParsedFormat = CsvDoc | MarkdownDoc | TextDoc | unknown

/** Extract the lowercased extension without the leading dot. */
export function extensionOf(path: string): string {
  const idx = path.lastIndexOf(".")
  if (idx === -1) return ""
  return path.slice(idx + 1).toLowerCase()
}

/**
 * Parse a file by extension. Returns `null` when the content is
 * unparseable under its declared format (e.g. malformed JSON) — the
 * caller decides whether that's an error or a missing value.
 */
export function parseByExtension(
  path: string,
  raw: string
): ParsedFormat | null {
  const ext = extensionOf(path)
  try {
    switch (ext) {
      case "json":
        return parseJson(raw)
      case "yaml":
      case "yml":
        return parseYaml(raw)
      case "csv":
        return parseCsv(raw)
      case "tsv":
        return parseTsv(raw)
      case "md":
      case "markdown":
        return parseMd(raw)
      case "html":
      case "htm":
      case "txt":
        return parseText(raw)
      default:
        return parseText(raw)
    }
  } catch {
    return null
  }
}

export {
  resolveWikilinks,
  collectAnchorSlugs,
  slugify,
  type ResolveWikilinksOptions,
} from "./wikilinks.js"

export { parseCsv, parseTsv, parseJson, parseMd, parseText, parseYaml }
export type { CsvDoc, MarkdownDoc, TextDoc }
