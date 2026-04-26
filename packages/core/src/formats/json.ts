/**
 * JSON format parser — returns whatever `JSON.parse` produces.
 *
 * Failure returns `null` so callers can surface it as a per-source
 * "error" status without taking down the whole render.
 */

export function parseJson(raw: string): unknown {
  if (raw.trim() === "") return null
  return JSON.parse(raw)
}
