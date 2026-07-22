/**
 * The `CanvakitPlugin` contract — one plugin PER OUTPUT TYPE (cv, report,
 * showreel, ...). The engine (`generate.ts` / `refine.ts`) is generic over
 * this contract and knows nothing about any specific type.
 *
 * Two plugin tiers, same interface:
 *   - DECLARATIVE (document types — cv / report / slide): `render` wraps
 *     `@canvakit/export`'s `exportCanvas` (Mustache template + data -> pdf/png).
 *     No custom render code, just a manifest.
 *   - CODE (video / showreel / anything with a bespoke pipeline): `render` is
 *     a hand-written function. Same interface, custom internals.
 *
 * `refine` is optional — a plugin that has no rubric/editableScope/apply simply
 * isn't refinable; `generate()` still works for it.
 */

import type { ZodType } from "zod"

/** The bytes a plugin's `render` produces, plus enough metadata to save/serve it. */
export interface Artifact {
  bytes: Buffer
  format: "pdf" | "png" | "html" | "mp4"
  filename: string
}

/** Context passed to `render` / `refine` — capabilities the plugin may need, not data. */
export interface PluginContext {
  /** Base directory sources with relative paths (e.g. `dataPath`) resolve against. */
  cwd?: string
  /**
   * Free-form extras a host passes through to a specific plugin — `@canvakit/agent`
   * stays generic (no plugin-specific types here; e.g. this package has zero
   * `@canvakit/designkit` dependency), so a plugin that needs a capability
   * beyond `cwd` reads it from here under its own well-known key and narrows
   * it itself (see `plugin-cv`'s `FETCH_FONT_FACES_EXTRA_KEY`). Same pattern
   * as `@canvakit/core`'s `ToolContext.extra`.
   */
  extra?: Record<string, unknown>
}

/**
 * One item of a plugin's quality rubric — "what good looks like" for this
 * output type. Free-text `criterion` (a critic reads these, human or LLM);
 * `weight` is an optional hint for a critic that scores rather than just
 * lists pass/fail.
 */
export interface RubricItem {
  id: string
  criterion: string
  weight?: number
}

/**
 * The ONLY things a plugin's `refine.apply` may mutate. This is a
 * declarative allow-list the critic (and any human reviewing an edit) can
 * check an `Edit` against — the engine never enforces it structurally (that's
 * on `apply`'s own implementation), but a well-behaved critic MUST constrain
 * the edits it proposes to fields named here.
 */
export interface EditScope {
  /** Dot-paths (or field names) into the plugin's `In` type that are safe to touch. */
  fields: string[]
  /** One-line human explanation of the boundary, e.g. "never touches prose content". */
  notes?: string
}

/**
 * A single proposed change from a critic. `path` should be one of
 * `EditScope.fields` (or a sub-path under one); `value` is the new value at
 * that path. Plugins interpret `path`/`value` themselves in `apply` — the
 * engine treats both as opaque.
 */
export interface Edit {
  path: string
  value: unknown
  reason?: string
}

/** A plugin's refine capability — rubric + boundary + the bounded mutator. */
export interface RefineCapability<In> {
  /** What "good" means for this output type. */
  rubric: RubricItem[]
  /** The only fields `apply` is allowed to touch. */
  editableScope: EditScope
  /**
   * Apply a bounded mutation to `input`, returning a NEW input (never mutate
   * in place). Must never invent or rewrite prose content that isn't inside
   * `editableScope` — e.g. the cv plugin's `apply` tweaks design tokens/
   * spacing/data trims, never the person's job history text.
   */
  apply(input: In, edit: Edit): In
}

/**
 * A canvakit agentic plugin — the uniform I/O contract every output type
 * implements. `In` is the plugin's own input shape (a template+data ref for
 * declarative plugins, whatever a code plugin needs for its own pipeline).
 */
export interface CanvakitPlugin<In> {
  /** Unique type key, e.g. "cv", "report", "showreel". Registry dispatch key. */
  type: string
  /** Zod schema validating `In` — `generate`/`refine` validate against this before render. */
  input: ZodType<In>
  /** The artifact format this plugin produces. */
  output: Artifact["format"]
  /** Render `input` to an artifact. Declarative plugins wrap `exportCanvas`; code plugins do their own thing. */
  render(input: In, ctx: PluginContext): Promise<Artifact>
  /**
   * Produce a PNG preview of `input` for the refine loop's critique step
   * (render -> screenshot(png) -> critique -> edit -> re-render). Optional —
   * a plugin with `refine` but no `preview` can't be refined (the loop needs
   * pixels to hand a critic); declarative document plugins implement this by
   * calling `exportCanvas` a second time with `{ format: "png" }` (see
   * `previewOf` in `preview.ts` for the shared helper), which is why the
   * engine doesn't need puppeteer of its own.
   */
  preview?(input: In, ctx: PluginContext): Promise<Buffer>
  /** Optional — presence means the plugin supports the `refine` agentic loop. */
  refine?: RefineCapability<In>
}

/** Result of validating unknown input against a plugin's own schema. */
export type ParsedInput =
  | { ok: true; value: object }
  | { ok: false; error: string }

/**
 * A type-erased VERB SET over one `CanvakitPlugin<In>` — the shape the
 * registry stores so a `Map`/list can hold plugins with different `In`
 * types side by side. There is deliberately no way to hand this object a
 * bare `object` and have it call `render`/`apply` with it directly (that
 * would need an unsound cast back to `In`); instead {@link ErasedPlugin.parse}
 * is the ONLY way in — it validates against the plugin's own zod schema
 * and returns a `ParsedHandle` whose `render`/`apply` closures already
 * capture the correctly-`In`-typed value from inside `erasePlugin`'s own
 * generic scope. No `any`, no `as` — the soundness comes from every
 * `In`-typed call happening inside the closure that already knows `In`.
 */
export interface ErasedPlugin {
  type: string
  output: Artifact["format"]
  refineMeta?: { rubric: RubricItem[]; editableScope: EditScope }
  /** `true` when the underlying plugin implements `preview` (the refine loop needs this). */
  hasPreview: boolean
  /** Validate `raw`; on success, returns a handle bound to the validated value. */
  parse(raw: unknown): ParsedInput
  /** Render a value previously returned by {@link ErasedPlugin.parse} (`ok: true` branch). */
  render(value: object, ctx: PluginContext): Promise<Artifact>
  /** PNG preview of a value previously returned by {@link ErasedPlugin.parse}. Throws if the plugin has no `preview`. */
  preview(value: object, ctx: PluginContext): Promise<Buffer>
  /** Apply an edit to a value previously returned by {@link ErasedPlugin.parse}. Throws if the plugin has no `refine`. */
  applyEdit(value: object, edit: Edit): object
}

/**
 * Erase a `CanvakitPlugin<In>`'s generic parameter into the registry's
 * storage shape. Every closure below is defined here, inside `erasePlugin`'s
 * own `<In>` scope, so `plugin.render(value, ctx)` and
 * `plugin.refine.apply(value, edit)` call the real `In`-typed methods with a
 * value zod has just proven (at runtime) matches `In` — no cast needed
 * because the type parameter is still in scope, not erased away, at the
 * point those calls happen.
 */
export function erasePlugin<In extends object>(
  plugin: CanvakitPlugin<In>
): ErasedPlugin {
  // `parsedByIdentity` lets `render`/`applyEdit` recover the precisely-`In`-typed
  // value for a `value: object` that in practice is always one `parse` just
  // handed back — a WeakMap keyed by object identity, not a cast.
  const parsedByIdentity = new WeakMap<object, In>()

  function recover(value: object): In {
    const typed = parsedByIdentity.get(value)
    if (typed === undefined) {
      throw new Error(
        `[canvakit-agent] "${plugin.type}" got a value that didn't come from this plugin's own parse() — engine bug.`
      )
    }
    return typed
  }

  return {
    type: plugin.type,
    output: plugin.output,
    refineMeta: plugin.refine
      ? { rubric: plugin.refine.rubric, editableScope: plugin.refine.editableScope }
      : undefined,
    hasPreview: plugin.preview !== undefined,
    parse(raw: unknown): ParsedInput {
      const result = plugin.input.safeParse(raw)
      if (!result.success) {
        return { ok: false, error: result.error.message }
      }
      parsedByIdentity.set(result.data, result.data)
      return { ok: true, value: result.data }
    },
    async render(value, ctx) {
      return plugin.render(recover(value), ctx)
    },
    async preview(value, ctx) {
      if (!plugin.preview) {
        throw new Error(
          `[canvakit-agent] plugin "${plugin.type}" has no preview() — cannot refine.`
        )
      }
      return plugin.preview(recover(value), ctx)
    },
    applyEdit(value, edit) {
      if (!plugin.refine) {
        throw new Error(
          `[canvakit-agent] plugin "${plugin.type}" has no refine capability.`
        )
      }
      const next = plugin.refine.apply(recover(value), edit)
      parsedByIdentity.set(next, next)
      return next
    },
  }
}
