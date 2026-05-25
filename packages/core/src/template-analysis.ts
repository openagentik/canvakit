/**
 * Mustache template analysis — sidecar checks the render pipeline runs
 * to give authors actionable feedback before they spiral on "the body
 * renders empty so the renderer must be broken".
 *
 * `extractTopLevelReferences` walks the Mustache token tree and returns
 * the identifier _heads_ used at the top level — for `{{doc.data.$body}}`
 * the head is `doc`. References inside a `{{#x}}…{{/x}}` block are not
 * surfaced because they resolve against `x`'s value, not the top-level
 * context — flagging them would chase false positives.
 */

import Mustache from "mustache"

const MUSTACHE_PSEUDO_IDENT = new Set([".", "this"])

export function extractTopLevelReferences(body: string): string[] {
  let tokens: unknown[]
  try {
    tokens = Mustache.parse(body) as unknown[]
  } catch {
    // Unparseable body — the engine will surface its own error during
    // render. Don't double-emit.
    return []
  }
  const refs = new Set<string>()
  walk(tokens, refs, 0)
  return Array.from(refs)
}

function walk(tokens: unknown[], refs: Set<string>, depth: number): void {
  for (const t of tokens) {
    if (!Array.isArray(t)) continue
    const type = t[0] as string
    const name = t[1] as string | undefined
    if ((type === "name" || type === "&") && depth === 0 && name) {
      addHead(refs, name)
    } else if (type === "#" || type === "^") {
      if (depth === 0 && name) addHead(refs, name)
      // Mustache stores the children at index 4 for sections.
      const children = t[4]
      if (Array.isArray(children)) walk(children, refs, depth + 1)
    }
  }
}

function addHead(refs: Set<string>, name: string): void {
  const head = name.split(".")[0]
  if (!head || MUSTACHE_PSEUDO_IDENT.has(head)) return
  refs.add(head)
}
