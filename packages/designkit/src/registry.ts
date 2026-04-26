/**
 * `DesignSourceRegistry` — pluggable resolver for design refs.
 *
 * A design ref is a `<scheme>:<id>` string. The registry dispatches
 * to a registered handler by scheme prefix. Schemes are extensible:
 * apps and packages register their own (`db:`, `npm:`, `https:`,
 * `tailwind-theme:`) without touching the bridge core.
 *
 * Built-in schemes:
 *
 *   - `dk:<id>`        — designkit preset shipped with `@agstudio/design-kit`.
 *                        Examples: `dk:heritage`, `dk:modern-minimal`.
 *   - `ws:<path>`      — workspace filesystem path. Accepts a leading `/`,
 *                        stripped automatically. Examples:
 *                        `ws:DESIGN.md`, `ws:_design/foo.md`,
 *                        `ws:/_design/foo.md`.
 *   - `kit:<slug>`     — sugar for `ws:_design/<slug>.md` — the canonical
 *                        location of a guild's authored design kits.
 *                        Examples: `kit:foo`, `kit:acme-editorial`.
 *
 * Plus a back-compat path: a bare `.md` filename (e.g. `brand.md`) or
 * a path containing `/` (`./_design/x.md`) resolves as a workspace
 * file — same as the previous `frontmatter.design` hint behaviour.
 *
 * Contract for resolvers:
 *   - **never throw** — return `null` on any failure (missing file,
 *     unknown preset, parse error). One `console.warn` per distinct
 *     failure so logs surface the issue without flooding.
 *   - return a `DesignArtifact` carrying `tokens` (mandatory) plus
 *     optional `tailwindExtend` and `fonts` for richer design packs.
 */

import { parseDesign, type DesignFrontmatter } from "@agstudio/design-kit"
import { getBuiltinPreset } from "@agstudio/design-kit/presets"
import { readText, type FilesystemLike } from "@canvakit/core"

/**
 * Output of a resolver. `tokens` is the only required field; richer
 * sources may also ship Tailwind theme overrides and explicit font
 * imports — both consumed by the relevant extensions when present.
 */
export interface DesignArtifact {
  /** CSS variable tokens — emitted as `:root { --color-* ... }`. */
  tokens: DesignFrontmatter
  /**
   * Optional Tailwind `theme.extend` overrides. Merged shallow-deep
   * (one level deep per top-level key) into `tailwindBridgeExtension`'s
   * default config.
   */
  tailwindExtend?: Record<string, Record<string, string>>
  /**
   * Optional explicit font import URLs / family declarations. When
   * present, the bridge uses these instead of (or in addition to)
   * the auto-detected Google Fonts list. Each entry yields a
   * `<link rel="stylesheet">` in the rendered body.
   */
  fonts?: Array<{ family: string; weights?: number[]; href?: string }>
}

/**
 * Context passed to every resolver. Currently exposes the canvakit
 * filesystem so `ws:` / `kit:` resolvers can read disk files. Future
 * resolvers may need other capabilities (HTTP fetcher, db handle) —
 * extend this struct as needed; resolvers ignore fields they don't
 * use.
 */
export interface DesignSourceContext {
  fs: FilesystemLike
}

export type DesignResolver = (
  ref: string,
  ctx: DesignSourceContext
) => Promise<DesignArtifact | null>

export interface DesignSource {
  /** Scheme prefix without the trailing colon — e.g. "dk", "ws", "db". */
  scheme: string
  resolve: DesignResolver
}

/** Internal: a resolver invoked when no scheme prefix matches. */
type FallbackResolver = (
  ref: string,
  ctx: DesignSourceContext
) => Promise<DesignArtifact | null>

/**
 * Registry instance. Apps may add custom schemes via `register()`.
 *
 * Default-exported singleton (`defaultRegistry`) ships with the three
 * built-in schemes wired. Apps that want isolation can `new
 * DesignSourceRegistry()` and pass it to the bridge.
 */
export class DesignSourceRegistry {
  #sources = new Map<string, DesignResolver>()
  #fallback: FallbackResolver | null = null

  register(source: DesignSource): void {
    this.#sources.set(source.scheme, source.resolve)
  }

  /**
   * Set the fallback resolver used when a ref has no recognised
   * scheme prefix. Default fallback treats the ref as a workspace
   * file path (back-compat with the original `frontmatter.design`
   * hint shape).
   */
  setFallback(resolver: FallbackResolver): void {
    this.#fallback = resolver
  }

  has(scheme: string): boolean {
    return this.#sources.has(scheme)
  }

  /**
   * Resolve a ref to a `DesignArtifact`. Splits on the first colon to
   * extract the scheme; dispatches to the registered handler. Falls
   * through to the fallback resolver (workspace path) when no scheme
   * matches — keeps `design: brand.md` shorthand working.
   */
  async resolve(
    ref: string,
    ctx: DesignSourceContext
  ): Promise<DesignArtifact | null> {
    if (!ref) return null

    const colonIdx = ref.indexOf(":")
    if (colonIdx > 0) {
      const scheme = ref.slice(0, colonIdx)
      const id = ref.slice(colonIdx + 1)
      const handler = this.#sources.get(scheme)
      if (handler) {
        return handler(id, ctx)
      }
      // Fall through to fallback — could be a path with a colon
      // (rare) or an unknown scheme. The fallback decides whether to
      // attempt resolution or warn.
    }

    if (this.#fallback) {
      return this.#fallback(ref, ctx)
    }

    console.warn(
      `[canvakit-designkit] No resolver matched design ref "${ref}". Register a scheme via DesignSourceRegistry.register() or use a built-in (dk: / ws: / kit:).`
    )
    return null
  }
}

// ── Built-in resolvers ──────────────────────────────────────────────

/**
 * `dk:<preset-id>` — built-in preset from `@agstudio/design-kit/presets`.
 */
const dkResolver: DesignResolver = async id => {
  const preset = getBuiltinPreset(id)
  if (!preset) {
    console.warn(
      `[canvakit-designkit] Unknown designkit preset "${id}" — dk: ref ignored. Available: heritage, modern-minimal, bold-tech, atelier, neon-grid, classic.`
    )
    return null
  }
  try {
    return { tokens: parseDesign(preset.source).tokens }
  } catch (err) {
    console.warn(
      `[canvakit-designkit] Failed to parse dk:${id}: ${
        err instanceof Error ? err.message : String(err)
      }`
    )
    return null
  }
}

/**
 * `ws:<path>` — workspace filesystem path. Accepts leading slash,
 * stripped automatically (Mastra fs treats leading-slash as absolute
 * + enforces containment).
 */
const wsResolver: DesignResolver = async (id, { fs }) => {
  const path = id.replace(/^\/+/, "")
  if (!path) {
    console.warn(`[canvakit-designkit] Empty ws: path.`)
    return null
  }
  try {
    if (!(await fs.exists(path))) {
      console.warn(`[canvakit-designkit] ws:${path} not found in workspace.`)
      return null
    }
    const source = await readText(fs, path)
    return { tokens: parseDesign(source).tokens }
  } catch (err) {
    console.warn(
      `[canvakit-designkit] Failed to load ws:${path}: ${
        err instanceof Error ? err.message : String(err)
      }`
    )
    return null
  }
}

/**
 * `kit:<slug>` — sugar for `ws:_design/<slug>.md`. The canonical
 * location of an authored guild kit.
 */
const kitResolver: DesignResolver = async (slug, ctx) => {
  if (!slug) {
    console.warn(`[canvakit-designkit] Empty kit: slug.`)
    return null
  }
  const cleanSlug = slug.replace(/^\/+|\.md$/g, "")
  return wsResolver(`_design/${cleanSlug}.md`, ctx)
}

/**
 * Fallback for refs without a recognised scheme: treat as workspace
 * filesystem path. Preserves back-compat with the original hint shapes
 * (`brand.md`, `./_design/x.md`, `_design/x.md`) used by templates
 * authored before the registry existed.
 */
const fallbackResolver: FallbackResolver = async (ref, ctx) => {
  const looksLikePath =
    /\.md$/i.test(ref) || ref.includes("/") || ref.startsWith(".")
  if (!looksLikePath) {
    console.warn(
      `[canvakit-designkit] Unrecognised design ref "${ref}". Use a scheme prefix (dk: / ws: / kit:) or a path ending in .md.`
    )
    return null
  }
  return wsResolver(ref, ctx)
}

/** Build a registry pre-populated with the three built-in schemes. */
export function createDefaultRegistry(): DesignSourceRegistry {
  const registry = new DesignSourceRegistry()
  registry.register({ scheme: "dk", resolve: dkResolver })
  registry.register({ scheme: "ws", resolve: wsResolver })
  registry.register({ scheme: "kit", resolve: kitResolver })
  registry.setFallback(fallbackResolver)
  return registry
}

/**
 * Default singleton — the bridge uses this unless an app passes its
 * own registry instance. Apps that want to add custom schemes
 * (`db:`, `npm:`, etc.) can either mutate this singleton or
 * instantiate a fresh one and wire it explicitly.
 */
export const defaultRegistry: DesignSourceRegistry = createDefaultRegistry()
