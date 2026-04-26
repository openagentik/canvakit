/**
 * `kind: tool` resolver — dispatches via a tool registry.
 *
 * When `registry` is supplied (e.g. canvakit/web's per-request
 * registry), resolution uses that instance. Otherwise it falls back
 * to the module-level default singleton — the path Guilde's boot
 * wiring and the CLI both rely on.
 *
 * Raw tool outputs pass straight through to the template context.
 * Shape is the tool's contract; canvakit doesn't reshape.
 */

import { invokeTool, type ToolContext, type ToolRegistry } from "../registry.js"
import type { ToolSource } from "../spec.js"

export async function resolveTool(
  source: ToolSource,
  ctx: ToolContext,
  registry?: ToolRegistry
): Promise<unknown> {
  if (registry) {
    return registry.invoke(source.ref, source.params, ctx)
  }
  return invokeTool(source.ref, source.params, ctx)
}
