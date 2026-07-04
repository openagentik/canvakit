/**
 * Minimal RFC-4180-style CSV/TSV parser.
 *
 * Shape: `{ columns: string[], rows: Record<string, string>[] }`.
 * Fields are always strings — number / date coercion is the template's
 * job (or a `$map`-style transformer once v2 ships). Keeping the shape
 * uniform means a Mustache template can iterate `rows` without knowing
 * the column types up front.
 *
 * Handles:
 *   - comma (`.csv`) or tab (`.tsv`) delimiter
 *   - quoted fields with embedded delimiters / newlines
 *   - escaped quote (`""` inside a quoted field → `"`)
 *   - CRLF or LF line endings
 *   - leading BOM
 *
 * Does NOT handle:
 *   - headerless files (caller must include a header row)
 *   - multi-row types (complex schemas — use JSON/YAML)
 *
 * Small enough to avoid a parser dependency (≈60 LOC) — trading bundle
 * size for an extra ~50 LOC of our own.
 */

export interface CsvDoc {
  columns: ReadonlyArray<string>
  rows: ReadonlyArray<Record<string, string>>
}

export function parseCsv(raw: string, delimiter = ","): CsvDoc {
  const records = parseRecords(stripBom(raw), delimiter)
  const header = records[0]
  if (!header) return { columns: [], rows: [] }
  const columns = header.map(c => c.trim())
  const rows = records
    .slice(1)
    // trailing newline produces a trailing empty record — drop it.
    .filter(record => !(record.length === 1 && record[0] === ""))
    .map(record => {
      const row: Record<string, string> = {}
      for (let i = 0; i < columns.length; i++) {
        const key = columns[i]
        if (key !== undefined) row[key] = record[i] ?? ""
      }
      return row
    })
  return { columns, rows }
}

export function parseTsv(raw: string): CsvDoc {
  return parseCsv(raw, "\t")
}

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

function parseRecords(raw: string, delim: string): string[][] {
  const records: string[][] = []
  let current: string[] = []
  let field = ""
  let inQuotes = false

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (inQuotes) {
      if (ch === '"') {
        // Escaped quote (`""`) or end of quoted field.
        if (raw[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === delim) {
      current.push(field)
      field = ""
      continue
    }
    if (ch === "\r") {
      // CRLF — let the following \n terminate the record. A lone CR
      // (classic-Mac line ending) has no following \n, so terminate the
      // record here rather than folding every row into one.
      if (raw[i + 1] === "\n") continue
      current.push(field)
      records.push(current)
      current = []
      field = ""
      continue
    }
    if (ch === "\n") {
      current.push(field)
      records.push(current)
      current = []
      field = ""
      continue
    }
    field += ch
  }
  // Flush final field if the file doesn't end with a newline.
  if (field !== "" || current.length > 0) {
    current.push(field)
    records.push(current)
  }
  return records
}
