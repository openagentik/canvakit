/**
 * `kind: file` resolver — read one file, parse by extension.
 *
 * Shorthand for `tool` + `readFile`. The parsed shape follows the
 * format contract in `formats/index.ts` (see `CANVAKIT.md §Format
 * contract`). Failure returns `null`; the caller surfaces the per-
 * source status.
 */

import { parseByExtension, type ParsedFormat } from "../formats/index.js"
import { readText, type FilesystemLike } from "../filesystem.js"
import { joinPath } from "../paths.js"
import type { FileSource } from "../spec.js"

export async function resolveFile(
  source: FileSource,
  fs: FilesystemLike,
  baseDir = ""
): Promise<ParsedFormat | null> {
  // Relative to the importing template's directory; an absolute `/x`
  // path resolves from the fs root (see `joinPath`).
  const path = joinPath(baseDir, source.path)
  if (!(await fs.exists(path))) return null
  let raw: string
  try {
    raw = await readText(fs, path)
  } catch {
    return null
  }
  return parseByExtension(path, raw)
}
