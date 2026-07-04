/**
 * `kind: query` resolver — multi-format file-set walk.
 *
 * Generalizes Guilde's markdown-only `queryFiles`: `include` accepts
 * one or more glob patterns, each matched file is parsed via the
 * shared format contract, and the result set is filtered / sorted /
 * projected on the parsed shape.
 *
 * Output shape: `[{ path, data }]` — `data` is whatever the format
 * parser produced. For markdown, that's `{ ...frontmatter, $body }`;
 * `where` / `sort` / `fields` operate on those keys. For CSV, `data`
 * is `{ columns, rows }`. Templates iterating a mixed result set need
 * to check the shape; a homogeneous `include` pattern is the common
 * case.
 */

import picomatch from "picomatch"
import { parseByExtension, type ParsedFormat } from "../formats/index.js"
import { readText, type FilesystemLike } from "../filesystem.js"
import { joinPath } from "../paths.js"
import type { QuerySource } from "../spec.js"

const MAX_FILES = 200

export interface QueryResultEntry {
  path: string
  data: ParsedFormat
}

export async function resolveQuery(
  source: QuerySource,
  fs: FilesystemLike,
  baseDir = ""
): Promise<QueryResultEntry[]> {
  const rawIncludes = Array.isArray(source.include)
    ? [...source.include]
    : [source.include]
  // Resolve each include pattern RELATIVE to the importing template's
  // directory (an absolute `/x` pattern resolves from the fs root).
  const includes = rawIncludes.map(p => joinPath(baseDir, p))
  const paths = await walkIncludes(fs, includes)
  const parsed = await Promise.all(paths.map(p => readAndParse(fs, p)))
  const entries: QueryResultEntry[] = []
  for (const entry of parsed) if (entry) entries.push(entry)
  const matched = source.where
    ? entries.filter(e => matchesWhere(flattenForFilter(e.data), source.where))
    : entries
  const sorted = source.sort ? sortEntries(matched, source.sort) : matched
  const limited = sorted.slice(0, source.limit ?? 50)
  const fields = source.fields
  if (!fields || fields.length === 0) return limited
  return limited.map(e => ({
    path: e.path,
    data: projectFields(e.data, fields),
  }))
}

async function readAndParse(
  fs: FilesystemLike,
  path: string
): Promise<QueryResultEntry | null> {
  let raw: string
  try {
    raw = await readText(fs, path)
  } catch {
    return null
  }
  const data = parseByExtension(path, raw)
  if (data == null) return null
  return { path, data }
}

// ── Globbing ────────────────────────────────────────────────────────

async function walkIncludes(
  fs: FilesystemLike,
  patterns: string[]
): Promise<string[]> {
  const out: string[] = []
  const seen = new Set<string>()
  for (const pattern of patterns) {
    const { root, glob } = splitRootAndGlob(pattern)
    const matcher = glob ? picomatch(glob, { dot: false }) : () => true
    let entries: ReadonlyArray<{ name: string; type?: "file" | "directory" }>
    try {
      entries = await fs.readdir(root, { recursive: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.type && entry.type !== "file") continue
      // Filter out hidden files (segments starting with `.`).
      if (entry.name.split("/").some(seg => seg.startsWith("."))) continue
      if (!matcher(entry.name)) continue
      const full = root ? `${root}/${entry.name}` : entry.name
      if (seen.has(full)) continue
      seen.add(full)
      out.push(full)
      if (out.length >= MAX_FILES) return out
    }
  }
  return out
}

/**
 * Split `/some/path/**\/*.md` into `{ root: "some/path", glob: "**\/*.md" }`.
 *
 * A bare path (no glob) returns `{ root: <path>, glob: undefined }` so
 * the walker grabs everything under it. The frontmatter parser is the
 * one place we emit the legacy `<path>/**\/*.md` interpretation for
 * `kind: queryFiles` back-compat; the query resolver itself just
 * honours whatever `include` pattern it received.
 */
function splitRootAndGlob(pattern: string): { root: string; glob?: string } {
  const normalized = pattern.replace(/^\/+/, "")
  const globStart = firstGlobCharIndex(normalized)
  if (globStart < 0) return { root: normalized }
  // Split at the last `/` before the first glob character so the root
  // is a concrete directory.
  const lastSlash = normalized.lastIndexOf("/", globStart)
  if (lastSlash < 0) return { root: "", glob: normalized }
  return {
    root: normalized.slice(0, lastSlash),
    glob: normalized.slice(lastSlash + 1),
  }
}

function firstGlobCharIndex(s: string): number {
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === "*" || ch === "?" || ch === "[" || ch === "{") return i
  }
  return -1
}

// ── Filter / sort / project on the parsed shape ─────────────────────

/**
 * Flatten parsed data into a plain map for `where` matching. Markdown
 * frontmatter is already flat — other shapes get spread for free.
 * Non-object parses (JSON string, YAML scalar) return `{}` so the
 * `where` predicate simply filters them out.
 */
function flattenForFilter(data: ParsedFormat): Record<string, unknown> {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>
  }
  return {}
}

function matchesWhere(
  fields: Record<string, unknown>,
  where: Record<string, unknown> | undefined
): boolean {
  if (!where) return true
  for (const [key, filterValue] of Object.entries(where)) {
    if (filterValue === undefined) continue
    if (key.endsWith("_in")) {
      const field = key.slice(0, -3)
      const actual = fields[field]
      const expected = Array.isArray(filterValue) ? filterValue : [filterValue]
      if (!expected.includes(actual)) return false
      continue
    }
    if (key.endsWith("_contains")) {
      const field = key.slice(0, -9)
      const actual = fields[field]
      const needle = String(filterValue).toLowerCase()
      if (Array.isArray(actual)) {
        if (!actual.some(v => String(v).toLowerCase().includes(needle)))
          return false
      } else if (
        actual === undefined ||
        actual === null ||
        !String(actual).toLowerCase().includes(needle)
      ) {
        return false
      }
      continue
    }
    if (key.endsWith("_before")) {
      const field = key.slice(0, -7)
      const actual = coerceForCompare(fields[field])
      const bound = coerceForCompare(filterValue)
      if (actual === null || bound === null) return false
      if (!(actual < bound)) return false
      continue
    }
    if (key.endsWith("_after")) {
      const field = key.slice(0, -6)
      const actual = coerceForCompare(fields[field])
      const bound = coerceForCompare(filterValue)
      if (actual === null || bound === null) return false
      if (!(actual >= bound)) return false
      continue
    }
    const actual = fields[key]
    if (Array.isArray(actual)) {
      if (!actual.includes(filterValue)) return false
    } else if (actual !== filterValue) {
      return false
    }
  }
  return true
}

function coerceForCompare(value: unknown): number | string | null {
  if (value === undefined || value === null) return null
  if (typeof value === "number") return value
  if (value instanceof Date) return value.getTime()
  if (typeof value === "string") {
    const asNumber = Number(value)
    if (!Number.isNaN(asNumber) && value.trim() !== "") return asNumber
    const asDate = Date.parse(value)
    if (!Number.isNaN(asDate)) return asDate
    return value
  }
  return null
}

function sortEntries(
  items: QueryResultEntry[],
  sort: string
): QueryResultEntry[] {
  const desc = sort.startsWith("-")
  const field = desc ? sort.slice(1) : sort
  return [...items].sort((a, b) => {
    const av = coerceForCompare(flattenForFilter(a.data)[field])
    const bv = coerceForCompare(flattenForFilter(b.data)[field])
    if (av === null && bv === null) return 0
    if (av === null) return 1
    if (bv === null) return -1
    if (av < bv) return desc ? 1 : -1
    if (av > bv) return desc ? -1 : 1
    return 0
  })
}

function projectFields(
  data: ParsedFormat,
  fields: ReadonlyArray<string>
): ParsedFormat {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data
  const source = data as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    if (field in source) out[field] = source[field]
  }
  return out
}
