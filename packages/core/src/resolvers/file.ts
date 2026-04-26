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
import type { FileSource } from "../spec.js"

export async function resolveFile(
  source: FileSource,
  fs: FilesystemLike
): Promise<ParsedFormat | null> {
  const path = normalizePath(source.path)
  if (!(await fs.exists(path))) return null
  let raw: string
  try {
    raw = await readText(fs, path)
  } catch {
    return null
  }
  return parseByExtension(path, raw)
}

function normalizePath(path: string): string {
  return path.replace(/^\/+/, "")
}
