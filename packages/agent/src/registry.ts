/**
 * `PluginSourceRegistry` — pluggable resolver for plugin types, mirroring
 * `@canvakit/designkit`'s `DesignSourceRegistry` scheme pattern (see
 * `packages/designkit/src/registry.ts`): a lookup key (`type` string,
 * "cv" / "report" / ...) dispatches across an ordered list of registered
 * SOURCES, each of which may or may not know that type.
 *
 * Why sources (plural) rather than a single Map<type, plugin>: the built-in
 * source is a static, statically-registered set of first-party plugins,
 * but a host app needs to layer its OWN plugins on top without forking the
 * engine — e.g. Guilde registering a per-guild manifest-backed source that
 * resolves plugin types defined by a guild's own agent pack (see the
 * `PluginSourceRegistry` doc comment below for the seam contract). Sources
 * are tried in registration order; the first to resolve a type wins, so a
 * host app registers its custom source before or after the built-in one
 * depending on whether it should override or fall back to first-party
 * plugins.
 *
 * Contract for a `PluginSource.resolve`:
 *   - **never throw** — return `null` when the type is unknown to this
 *     source (unknown id, missing manifest, parse error). One
 *     `console.warn` per distinct failure so logs surface the issue
 *     without flooding, matching `DesignSourceRegistry`'s resolver
 *     contract.
 *   - a source may be purely static (an in-memory list, as the built-in
 *     one is) or dynamic (fetch a manifest from disk/DB per call).
 *
 * Plugins are stored type-erased (`ErasedPlugin`, see `types.ts`) so a
 * single registry can hold plugins whose `In` types differ — `erasePlugin`
 * is the (cast-free) boundary that makes that sound.
 */

import type { CanvakitPlugin, ErasedPlugin } from "./types.js"
import { erasePlugin } from "./types.js"

/** A source of plugins — resolves a `type` key to a plugin, or `null`. */
export interface PluginSource {
  /** Human-readable name for diagnostics (e.g. "builtin", "guild:acme"). */
  name: string
  /**
   * Resolve `type` to a plugin. Return `null` (never throw) when this
   * source doesn't know the type — the registry falls through to the next
   * registered source.
   */
  resolve(
    type: string
  ): Promise<ErasedPlugin | null> | ErasedPlugin | null
  /** Optional — enumerate every type this source can resolve, for discovery/listing. */
  list?(): Promise<ReadonlyArray<string>> | ReadonlyArray<string>
}

/**
 * A registry of plugin sources, tried in registration order. Apps that want
 * an isolated registry (tests, a sandboxed host) can `new
 * PluginSourceRegistry()`; most callers use the exported `defaultRegistry`
 * singleton.
 *
 * ── Guild seam (future, not built here) ──────────────────────────────
 * A per-guild manifest source is just another `PluginSource`: its
 * `resolve(type)` reads a guild-scoped manifest (DB row / workspace file)
 * describing a declarative plugin (template ref + data ref + input schema
 * shape), builds a `CanvakitPlugin` from it, and returns `erasePlugin(that)`
 * — no engine change needed. Register it ahead of the builtin source
 * (`registry.register(guildSource)` before the one holding
 * first-party plugins) so a guild's own "cv" manifest can shadow the
 * first-party one, or after it to only supply types the builtin source
 * doesn't have. This package does not implement that source — it only
 * guarantees the seam.
 */
export class PluginSourceRegistry {
  #sources: PluginSource[] = []

  /** Register a source. Later registrations are tried after earlier ones. */
  register(source: PluginSource): void {
    this.#sources.push(source)
  }

  /**
   * Register a single concrete plugin as an ad-hoc static source — sugar
   * for the common "I just have one plugin object" case (a plugin
   * package's own `register(registry)` export). Erases `plugin` itself
   * (rather than delegating to `staticPluginSource`, whose parameter type
   * would force erasure before this call and lose the same soundness
   * `erasePlugin` gives us here, inside `In`'s own scope).
   */
  registerPlugin<In extends object>(plugin: CanvakitPlugin<In>): void {
    const erased = erasePlugin(plugin)
    this.register({
      name: plugin.type,
      resolve: type => (type === erased.type ? erased : null),
      list: () => [erased.type],
    })
  }

  /**
   * Resolve `type` against every registered source in order; the first
   * non-null result wins. Returns `null` if no source resolves it.
   */
  async resolve(type: string): Promise<ErasedPlugin | null> {
    for (const source of this.#sources) {
      let plugin: ErasedPlugin | null
      try {
        plugin = await source.resolve(type)
      } catch (err) {
        console.warn(
          `[canvakit-agent] source "${source.name}" threw resolving type "${type}" — skipping: ${
            err instanceof Error ? err.message : String(err)
          }`
        )
        continue
      }
      if (plugin) return plugin
    }
    return null
  }

  /** Enumerate every type discoverable across all sources that expose `list`. De-duplicated, sorted. */
  async list(): Promise<ReadonlyArray<string>> {
    const seen = new Set<string>()
    for (const source of this.#sources) {
      if (!source.list) continue
      let types: ReadonlyArray<string>
      try {
        types = await source.list()
      } catch (err) {
        console.warn(
          `[canvakit-agent] list() for source "${source.name}" threw — skipping: ${
            err instanceof Error ? err.message : String(err)
          }`
        )
        continue
      }
      for (const t of types) seen.add(t)
    }
    return [...seen].sort()
  }
}

/**
 * A source backed by a static, in-process list of already-erased plugins.
 * Exposed so callers (a plugin package's own registration helper, a
 * scaffolded plugin) don't need to hand-roll the `PluginSource` interface
 * for the common case of "I have some plugins, register them". Callers
 * with concretely-typed `CanvakitPlugin<In>` values erase each one (via
 * `erasePlugin` — sound because it runs inside that plugin's own `In`
 * scope) before building the array this takes; `eraseAll` below is the
 * convenience for that.
 */
export function staticPluginSource(
  name: string,
  plugins: ReadonlyArray<ErasedPlugin>
): PluginSource {
  const byType = new Map<string, ErasedPlugin>(plugins.map(p => [p.type, p]))
  return {
    name,
    resolve: type => byType.get(type) ?? null,
    list: () => [...byType.keys()],
  }
}

/**
 * Erase a single `CanvakitPlugin<In>`. Re-exported from here (alongside
 * `erasePlugin` in `types.ts`) so callers building a plugin list for
 * `staticPluginSource`/`createRegistry` have one import path.
 */
export { erasePlugin }

/** Build a registry with the given already-erased plugins as its one builtin source. */
export function createRegistry(
  plugins: ReadonlyArray<ErasedPlugin> = []
): PluginSourceRegistry {
  const registry = new PluginSourceRegistry()
  registry.register(staticPluginSource("builtin", plugins))
  return registry
}

/**
 * Default singleton — starts empty. Plugin packages (e.g. the `cv` plugin)
 * call `defaultRegistry.registerPlugin(cvPlugin)` (typically via a
 * side-effecting `register()` export) once at host-app startup.
 */
export const defaultRegistry: PluginSourceRegistry = createRegistry()
