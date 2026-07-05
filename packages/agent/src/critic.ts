/**
 * `RefineCritic` — the injectable judge in the refine loop
 * (render -> screenshot(png) -> critic.critique(...) -> plugin.refine.apply(edit) -> re-render).
 *
 * The engine depends only on this interface, never on a concrete critic —
 * `refine.ts` takes one as an option. Ship two implementations here:
 *   - `StubCritic` — deterministic, no network, used in engine tests (this
 *     file) and any test of a plugin's own refine loop.
 *   - the real adapter lives in `critic-vision.ts` (a separate module) so
 *     importing this file never pulls in an LLM client.
 */

import type { EditScope, Edit, RubricItem } from "./types.js"

/** What the critic returns after looking at one render's preview. */
export interface CritiqueResult {
  /** `true` when the critic judges the artifact good enough — stop refining. */
  done: boolean
  /** Proposed edits for this pass. Empty when `done` (or when the critic has nothing to suggest). */
  edits: Edit[]
  /** Free-text explanation — surfaced in refine's trace for debugging/audit. */
  notes: string
}

/** The critic contract — swappable, the engine never hard-codes an implementation. */
export interface RefineCritic {
  critique(
    preview: Buffer,
    rubric: RubricItem[],
    editableScope: EditScope
  ): Promise<CritiqueResult>
}

export interface StubCriticOptions {
  /**
   * How many `critique()` calls return `done: false` (with a scripted edit)
   * before the critic reports `done: true`. Default 1 — one pass of
   * scripted edits, then converge. 0 means converge immediately (no edits
   * ever proposed).
   */
  passes?: number
  /**
   * Edits to propose on each non-final pass, cycling if there are fewer
   * edits than `passes`. Default: a single harmless edit is NOT invented —
   * an empty array, so a `StubCritic` with no edits configured just
   * counts down passes and proposes nothing (useful for testing the loop's
   * termination/budget behaviour in isolation from any real edit).
   */
  edits?: Edit[]
}

/**
 * A deterministic critic for tests: no vision call, no network. Returns
 * `done: false` with the configured `edits` for `passes` calls, then
 * `done: true`. Lets a plugin's (or the engine's) refine-loop test assert
 * exact iteration counts and exact edits applied — no LLM nondeterminism.
 */
export class StubCritic implements RefineCritic {
  #remaining: number
  readonly #edits: Edit[]

  constructor(opts: StubCriticOptions = {}) {
    this.#remaining = opts.passes ?? 1
    this.#edits = opts.edits ?? []
  }

  async critique(): Promise<CritiqueResult> {
    if (this.#remaining <= 0) {
      return { done: true, edits: [], notes: "StubCritic: converged." }
    }
    this.#remaining -= 1
    return {
      done: false,
      edits: this.#edits,
      notes: `StubCritic: scripted pass, ${this.#remaining} remaining.`,
    }
  }
}
