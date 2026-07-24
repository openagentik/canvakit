/**
 * `RendererRegistry` — a reel style is a `VisualRenderer`, picked by name.
 *
 * Mirrors `@canvakit/showreel`'s `SceneTemplateRegistry`
 * (`templates/registry.ts:98-181`) in shape: `register()` / `resolve()` /
 * `list()`, never-throw (an unknown name warns + returns `null`), plus a
 * `createDefault…()` + default-singleton pair. `resolveVisualRenderer({
 * renderer })` (`renderer/index.ts:73-78`) is already the injection hook
 * into `@canvakit/showreel` — this registry only produces that `renderer`
 * argument by name, so a new style plugs in via `register()` with ZERO
 * `@canvakit/showreel` change.
 */

import { agenticVisualRenderer } from "@canvakit/showreel-agentic"
import type { AgenticVisualRendererConfig } from "@canvakit/showreel-agentic"
import { htmlStillVisualRenderer } from "@canvakit/showreel"
import type { VisualRenderer } from "@canvakit/showreel"

import { replicateAnimeVisualRenderer } from "./renderer.js"
import type { ReplicateAnimeVisualRendererConfig } from "./renderer.js"
import { replicateAnimeStillVisualRenderer } from "./still-renderer.js"
import type { ReplicateAnimeStillVisualRendererConfig } from "./still-renderer.js"

/** One reel style: a name, and a factory producing its `VisualRenderer`. */
export interface ReelStyle {
  name: string
  makeRenderer(config?: unknown): VisualRenderer
}

export class RendererRegistry {
  #styles = new Map<string, ReelStyle>()

  register(style: ReelStyle): void {
    this.#styles.set(style.name, style)
  }

  has(name: string): boolean {
    return this.#styles.has(name)
  }

  /** Resolve a style name to a fresh `VisualRenderer` instance. Never throws — an unknown name warns and returns `null`. */
  resolve(name: string, config?: unknown): VisualRenderer | null {
    const style = this.#styles.get(name)
    if (!style) {
      console.warn(
        `[canvakit-showreel-replicate] No reel style registered for "${name}". ` +
          `Register one via RendererRegistry.register() or use a built-in ` +
          `(replicate-anime, html-still, agentic).`
      )
      return null
    }
    return style.makeRenderer(config)
  }

  /** Every registered style name, sorted. */
  list(): string[] {
    return [...this.#styles.keys()].sort()
  }
}

/** Build a registry pre-populated with the built-in styles. */
export function createDefaultRendererRegistry(): RendererRegistry {
  const registry = new RendererRegistry()
  registry.register({
    name: "replicate-anime",
    makeRenderer: config => replicateAnimeVisualRenderer(config as ReplicateAnimeVisualRendererConfig | undefined),
  })
  registry.register({
    name: "replicate-anime-still",
    makeRenderer: config =>
      replicateAnimeStillVisualRenderer(config as ReplicateAnimeStillVisualRendererConfig | undefined),
  })
  registry.register({
    name: "html-still",
    makeRenderer: () => htmlStillVisualRenderer,
  })
  registry.register({
    name: "agentic",
    makeRenderer: config => agenticVisualRenderer(config as AgenticVisualRendererConfig | undefined),
  })
  return registry
}

/** Default singleton — `resolveReelStyle` and `@agstudio/short-video-kit` use this. */
export const defaultRendererRegistry: RendererRegistry = createDefaultRendererRegistry()

/** Resolve a style name against the default registry. Never throws. */
export function resolveReelStyle(name: string, config?: unknown): VisualRenderer | null {
  return defaultRendererRegistry.resolve(name, config)
}
