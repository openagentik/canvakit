/**
 * `refine(type, input, opts?)` — the agentic loop:
 *
 *   render -> screenshot(png) -> critic.critique(preview, rubric, editableScope)
 *          -> plugin.refine.apply(edit) -> re-render -> ... until converged
 *          or budget exhausted.
 *
 * Generic over any plugin with a `refine` capability and a `preview` method
 * — the loop itself never inspects `type`-specific data. The critic is
 * injected (default: {@link StubCritic}, deterministic — a caller wanting
 * the real vision critic passes one explicitly from `critic-vision.ts`).
 */

import type { RefineCritic } from "./critic.js"
import { StubCritic } from "./critic.js"
import type { PluginSourceRegistry } from "./registry.js"
import { defaultRegistry } from "./registry.js"
import { InvalidPluginInputError, UnknownPluginTypeError } from "./generate.js"
import type { Artifact, Edit, PluginContext } from "./types.js"

export interface RefineOptions {
  registry?: PluginSourceRegistry
  ctx?: PluginContext
  /** Injected critic. Defaults to a one-pass {@link StubCritic} (deterministic, no network). */
  critic?: RefineCritic
  /** Hard cap on critique/edit rounds, regardless of what the critic reports. Default 5. */
  maxRounds?: number
}

/** One row of the loop's trace — surfaced so callers/tests can inspect what happened each round. */
export interface RefineRound {
  round: number
  edits: Edit[]
  notes: string
  done: boolean
}

export interface RefineResult {
  artifact: Artifact
  /** Whether the critic reported `done: true` before `maxRounds` was hit. */
  converged: boolean
  rounds: RefineRound[]
}

export class PluginNotRefinableError extends Error {
  constructor(public readonly type: string, reason: string) {
    super(`[canvakit-agent] plugin "${type}" cannot be refined: ${reason}`)
    this.name = "PluginNotRefinableError"
  }
}

/**
 * Run the refine loop for `type`/`input`. Throws {@link UnknownPluginTypeError}
 * / {@link InvalidPluginInputError} the same way `generate` does, plus
 * {@link PluginNotRefinableError} when the resolved plugin has no `refine`
 * capability or no `preview` (the loop can't get pixels to critique).
 */
export async function refine(
  type: string,
  input: unknown,
  opts: RefineOptions = {}
): Promise<RefineResult> {
  const registry = opts.registry ?? defaultRegistry
  const ctx = opts.ctx ?? {}
  const maxRounds = opts.maxRounds ?? 5
  const critic = opts.critic ?? new StubCritic()

  const plugin = await registry.resolve(type)
  if (!plugin) {
    throw new UnknownPluginTypeError(type)
  }
  if (!plugin.refineMeta) {
    throw new PluginNotRefinableError(type, "no refine capability declared.")
  }
  if (!plugin.hasPreview) {
    throw new PluginNotRefinableError(
      type,
      "no preview() — the loop needs pixels to hand the critic."
    )
  }

  const parsed = plugin.parse(input)
  if (!parsed.ok) {
    throw new InvalidPluginInputError(type, parsed.error)
  }

  const { rubric, editableScope } = plugin.refineMeta
  let current = parsed.value
  const rounds: RefineRound[] = []

  for (let round = 1; round <= maxRounds; round += 1) {
    const preview = await plugin.preview(current, ctx)
    const result = await critic.critique(preview, rubric, editableScope)
    rounds.push({
      round,
      edits: result.edits,
      notes: result.notes,
      done: result.done,
    })
    if (result.done || result.edits.length === 0) {
      const artifact = await plugin.render(current, ctx)
      return { artifact, converged: result.done, rounds }
    }
    for (const edit of result.edits) {
      current = plugin.applyEdit(current, edit)
    }
  }

  // Budget exhausted without the critic reporting `done` — still return the
  // best artifact produced from the last edited input, marked unconverged.
  const artifact = await plugin.render(current, ctx)
  return { artifact, converged: false, rounds }
}
