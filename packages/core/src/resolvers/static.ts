/**
 * `kind: static` resolver — literal pass-through. No fetch, no parse.
 */

import type { StaticSource } from "../spec.js"

export function resolveStatic(source: StaticSource): unknown {
  return source.value
}
