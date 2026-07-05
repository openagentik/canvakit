/**
 * `SceneTemplateRegistry` — a scene IS a canvakit-core canva.
 *
 * A scene template ref is a `<scheme>:<id>` string, dispatched by scheme
 * prefix — same shape as `@canvakit/designkit`'s `DesignSourceRegistry`
 * (the "patron"): `resolve()` never throws (warns + returns `null`),
 * `register()` adds a scheme, `list()` aggregates every scheme that opts
 * in, and a bare name with no scheme (`"hero-split"`) falls back to
 * `builtin:hero-split` — the same "un-prefixed ref is sugar" trick
 * designkit uses for its own fallback resolver.
 *
 * Built-in schemes:
 *
 *   - `builtin:<id>` — a canva shipped with `@canvakit/showreel` itself.
 *     These are the templates the html-still renderer used to hand-roll
 *     as `SCENE_TEMPLATES` (`hero-split`, `cta-card`) — now real canvakit
 *     templates rendered via `renderCanva`. `hero` / `cta` are ergonomic
 *     aliases for the same two canva.
 *   - `ws:<path>` — a canva authored in the workspace (e.g.
 *     `ws:_scenes/cold-open.md`). Slots are derived from the template's
 *     own top-level `{{placeholder}}` references.
 */

import {
  extractTopLevelReferences,
  parseTemplate,
  readText,
  type FilesystemLike,
} from "@canvakit/core"

import type { SceneItem } from "../core/index.js"

/** `SceneItem.data` — an arbitrary map of scene fields (title, subtitle, …). */
export type SceneData = SceneItem["data"]

/**
 * Reserved for a future CSS motion preset system — a canva can name a
 * preset + duration override without the renderer hard-coding either.
 * Not consumed by `renderCanva` yet; carried through so authors can
 * declare it once the CSS-motion layer lands.
 */
export interface SceneMotionSpec {
  /** named motion preset the canva's CSS opts into, e.g. "fade-in" */
  preset?: string
  /** motion duration override in ms; falls back to the scene's declared duration */
  durationMs?: number
}

/**
 * A scene, as a canvakit-core canva: `source` is template text (frontmatter
 * + mustache body) `@canvakit/core` `render()` can consume directly.
 */
export interface SceneTemplate {
  /** canonical resolved ref, e.g. "builtin:hero-split" */
  id: string
  /** canvakit-core template text — frontmatter + mustache body */
  source: string
  /** merged UNDER caller-supplied `data` (`data` wins on key conflict) */
  defaults?: SceneData
  /** data fields the canva expects — title, subtitle, stat, … */
  slots: string[]
  motion?: SceneMotionSpec
}

/** Context a scene-template resolution needs — the workspace filesystem,
 *  for `ws:` refs. Same shape as designkit's `DesignSourceContext`. */
export interface SceneTemplateContext {
  fs: FilesystemLike
}

export type SceneTemplateResolver = (
  id: string,
  ctx: SceneTemplateContext
) => Promise<SceneTemplate | null>

/** One scene template discoverable via `SceneTemplateRegistry.list()`. */
export interface SceneTemplateEntry {
  /** the full ref that would resolve this entry, e.g. "builtin:hero-split" */
  ref: string
  scheme: string
}

/** Optional — a scheme with no `list` simply doesn't contribute to
 *  `list()`'s aggregate; it's still fully resolvable via `resolve()`.
 *  Same never-throw contract as `SceneTemplateResolver`. */
export type SceneTemplateLister = (
  ctx: SceneTemplateContext
) => Promise<SceneTemplateEntry[]>

export interface SceneTemplateSource {
  /** scheme prefix without the trailing colon — e.g. "builtin", "ws" */
  scheme: string
  resolve: SceneTemplateResolver
  list?: SceneTemplateLister
}

export class SceneTemplateRegistry {
  #sources = new Map<string, SceneTemplateResolver>()
  #listers = new Map<string, SceneTemplateLister>()

  register(source: SceneTemplateSource): void {
    this.#sources.set(source.scheme, source.resolve)
    if (source.list) {
      this.#listers.set(source.scheme, source.list)
    } else {
      this.#listers.delete(source.scheme)
    }
  }

  has(scheme: string): boolean {
    return this.#sources.has(scheme)
  }

  /**
   * Resolve a ref to a `SceneTemplate`. Splits on the first colon to
   * extract the scheme. A ref with no scheme (no colon, or a leading
   * colon) is sugar for `builtin:<ref>` — never throws; an unknown
   * scheme or unknown id warns once and returns `null`.
   */
  async resolve(
    ref: string,
    ctx: SceneTemplateContext
  ): Promise<SceneTemplate | null> {
    if (!ref) {
      console.warn("[canvakit-showreel] Empty scene template ref.")
      return null
    }

    const colonIdx = ref.indexOf(":")
    if (colonIdx <= 0) {
      return this.resolve(`builtin:${ref}`, ctx)
    }

    const scheme = ref.slice(0, colonIdx)
    const id = ref.slice(colonIdx + 1)
    const handler = this.#sources.get(scheme)
    if (!handler) {
      console.warn(
        `[canvakit-showreel] No resolver matched scene template ref "${ref}". ` +
          `Register a scheme via SceneTemplateRegistry.register() or use a built-in (builtin:/ws:).`
      )
      return null
    }
    return handler(id, ctx)
  }

  /**
   * Enumerate every scene template discoverable across schemes that expose
   * a `list`. Aggregated result is sorted by `(scheme, ref)` and
   * de-duplicated by `ref`. Per-lister isolation matches `resolve()`'s
   * never-throw contract — a misbehaving lister is warned about and
   * skipped rather than crashing the aggregate.
   */
  async list(ctx: SceneTemplateContext): Promise<SceneTemplateEntry[]> {
    const seen = new Set<string>()
    const out: SceneTemplateEntry[] = []
    for (const [scheme, lister] of this.#listers.entries()) {
      let entries: SceneTemplateEntry[]
      try {
        entries = await lister(ctx)
      } catch (err) {
        console.warn(
          `[canvakit-showreel] list() lister for scheme "${scheme}:" threw — skipping: ${
            err instanceof Error ? err.message : String(err)
          }`
        )
        continue
      }
      for (const entry of entries) {
        if (seen.has(entry.ref)) continue
        seen.add(entry.ref)
        out.push(entry)
      }
    }
    return out.sort((a, b) => {
      if (a.scheme !== b.scheme) return a.scheme.localeCompare(b.scheme)
      return a.ref.localeCompare(b.ref)
    })
  }
}

// ── Built-in scheme: `builtin:<id>` ─────────────────────────────────

/**
 * The `hero-split` canva — ported verbatim (markup + CSS) from the old
 * hand-rolled `renderHeroSplit` in `renderer/index.ts`. The accent color
 * now flows through `$design.colors.accent` (the designkit context
 * bridge — see `render-canva.ts`) instead of a JS template-literal
 * interpolation; every other rule is unchanged.
 */
const HERO_SPLIT_SOURCE = `---
template: true
---
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        width: 100vw;
        height: 100vh;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .hero-split { display: flex; width: 100%; height: 100%; }
      .hero-split__panel { flex: 1; display: flex; align-items: center; justify-content: center; padding: 4vw; }
      .hero-split__panel--accent { background: {{$design.colors.accent}}; color: #ffffff; }
      .hero-split__panel--dark { background: #0a0a0f; color: #e6e6f0; }
      .hero-split h1 { font-size: 4vw; font-weight: 700; margin: 0; }
      .hero-split p { font-size: 2vw; margin: 0; }
    </style>
  </head>
  <body>
    <div class="hero-split">
      <div class="hero-split__panel hero-split__panel--accent"><h1>{{title}}</h1></div>
      <div class="hero-split__panel hero-split__panel--dark"><p>{{subtitle}}</p></div>
    </div>
  </body>
</html>
`

/**
 * The `cta-card` canva — ported verbatim from the old `renderCtaCard`.
 * The `{{#cta}}…{{/cta}}` section reproduces the old `cta ? … : ""`
 * ternary (mustache renders a falsy/empty section as nothing).
 */
const CTA_CARD_SOURCE = `---
template: true
---
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        width: 100vw;
        height: 100vh;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .cta-card { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #0a0a0f; }
      .cta-card__box { text-align: center; color: #ffffff; }
      .cta-card h1 { font-size: 5vw; font-weight: 700; margin: 0 0 1.5vw; }
      .cta-card__cta { display: inline-block; padding: 1vw 3vw; border-radius: 999px; background: {{$design.colors.accent}}; font-size: 2vw; font-weight: 600; }
    </style>
  </head>
  <body>
    <div class="cta-card">
      <div class="cta-card__box">
        <h1>{{title}}</h1>
        {{#cta}}<div class="cta-card__cta">{{cta}}</div>{{/cta}}
      </div>
    </div>
  </body>
</html>
`

interface BuiltinCanva {
  source: string
  slots: string[]
}

const BUILTIN_CANVAS: Record<string, BuiltinCanva> = {
  "hero-split": { source: HERO_SPLIT_SOURCE, slots: ["title", "subtitle"] },
  // ergonomic alias — same canva, shorter ref.
  hero: { source: HERO_SPLIT_SOURCE, slots: ["title", "subtitle"] },
  "cta-card": { source: CTA_CARD_SOURCE, slots: ["title", "cta"] },
  cta: { source: CTA_CARD_SOURCE, slots: ["title", "cta"] },
}

const builtinResolver: SceneTemplateResolver = async id => {
  const canva = BUILTIN_CANVAS[id]
  if (!canva) {
    console.warn(
      `[canvakit-showreel] Unknown builtin scene template "builtin:${id}" — available: ` +
        `${Object.keys(BUILTIN_CANVAS).join(", ")}.`
    )
    return null
  }
  return { id: `builtin:${id}`, source: canva.source, slots: canva.slots, defaults: {} }
}

const builtinLister: SceneTemplateLister = async () => {
  return Object.keys(BUILTIN_CANVAS).map(id => ({ ref: `builtin:${id}`, scheme: "builtin" }))
}

// ── `ws:<path>` — a canva authored in the workspace ─────────────────

const wsResolver: SceneTemplateResolver = async (id, { fs }) => {
  const path = id.replace(/^\/+/, "")
  if (!path) {
    console.warn("[canvakit-showreel] Empty ws: scene template path.")
    return null
  }
  // A `ws:` ref addresses a canva INSIDE the workspace — the backing fs
  // (`createLocalFs`) resolves against cwd without containment, so a `..`
  // segment could escape it and read arbitrary host files. `item.template`
  // may be attacker-influenced, so refuse any traversal outright.
  if (path.split("/").some(segment => segment === "..")) {
    console.warn(`[canvakit-showreel] ws: path "${path}" escapes the workspace — refused.`)
    return null
  }
  try {
    if (!(await fs.exists(path))) {
      console.warn(`[canvakit-showreel] ws:${path} not found in workspace.`)
      return null
    }
    const source = await readText(fs, path)
    const { template } = parseTemplate(source, path)
    const slots = template ? extractTopLevelReferences(template.body) : []
    return { id: `ws:${path}`, source, slots, defaults: {} }
  } catch (err) {
    console.warn(
      `[canvakit-showreel] Failed to load ws:${path}: ${
        err instanceof Error ? err.message : String(err)
      }`
    )
    return null
  }
}

/** Build a registry pre-populated with the built-in schemes. */
export function createDefaultSceneTemplateRegistry(): SceneTemplateRegistry {
  const registry = new SceneTemplateRegistry()
  registry.register({ scheme: "builtin", resolve: builtinResolver, list: builtinLister })
  registry.register({ scheme: "ws", resolve: wsResolver })
  return registry
}

/** Default singleton — `resolveSceneTemplate` uses this. */
export const defaultSceneTemplateRegistry: SceneTemplateRegistry =
  createDefaultSceneTemplateRegistry()

/** Resolve a scene template ref against the default registry. Never throws. */
export function resolveSceneTemplate(
  ref: string,
  ctx: SceneTemplateContext
): Promise<SceneTemplate | null> {
  return defaultSceneTemplateRegistry.resolve(ref, ctx)
}
