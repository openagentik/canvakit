/**
 * YAML format parser — thin wrapper around the `yaml` package.
 *
 * Returns whatever the document is (map, array, scalar). Empty files
 * parse as `null`; templates should use `$fallback`-style literal
 * defaults if they need a shape guarantee.
 */

import { parse as parseYamlRaw } from "yaml"

export function parseYaml(raw: string): unknown {
  if (raw.trim() === "") return null
  return parseYamlRaw(raw)
}
