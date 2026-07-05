/**
 * `generate(type, input, opts?)` — resolve a plugin by type, validate
 * `input` against the plugin's own schema, render it, return the artifact.
 * The one-shot half of the engine (no critique loop) — `refine.ts` builds
 * on top of this for the agentic loop.
 */

import type { PluginSourceRegistry } from "./registry.js"
import { defaultRegistry } from "./registry.js"
import type { Artifact, PluginContext } from "./types.js"

export interface GenerateOptions {
  /** Registry to resolve `type` against. Defaults to the package-level singleton. */
  registry?: PluginSourceRegistry
  ctx?: PluginContext
}

export class UnknownPluginTypeError extends Error {
  constructor(public readonly type: string) {
    super(
      `[canvakit-agent] no plugin registered for type "${type}". Register one via registry.registerPlugin(...) before calling generate/refine.`
    )
    this.name = "UnknownPluginTypeError"
  }
}

export class InvalidPluginInputError extends Error {
  constructor(
    public readonly type: string,
    public readonly detail: string
  ) {
    super(`[canvakit-agent] invalid input for plugin "${type}": ${detail}`)
    this.name = "InvalidPluginInputError"
  }
}

/**
 * Resolve `type` in the registry, validate `input`, render, return the
 * artifact. Throws {@link UnknownPluginTypeError} / {@link InvalidPluginInputError}
 * on the two failure modes a caller should handle distinctly (unknown type
 * vs bad input for a known type) rather than a generic Error.
 */
export async function generate(
  type: string,
  input: unknown,
  opts: GenerateOptions = {}
): Promise<Artifact> {
  const registry = opts.registry ?? defaultRegistry
  const plugin = await registry.resolve(type)
  if (!plugin) {
    throw new UnknownPluginTypeError(type)
  }
  const parsed = plugin.parse(input)
  if (!parsed.ok) {
    throw new InvalidPluginInputError(type, parsed.error)
  }
  return plugin.render(parsed.value, opts.ctx ?? {})
}
