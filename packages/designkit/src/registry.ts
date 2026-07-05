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
import { getBuiltinPreset, getBuiltinPresets } from "@agstudio/design-kit/presets"
import {
  readText,
  type FilesystemEntry,
  type FilesystemLike,
} from "@canvakit/core"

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

/** One design source discoverable via `DesignSourceRegistry.list()`. */
export interface DesignSourceEntry {
  /** the full ref that would resolve this entry, e.g. "dk:heritage" */
  ref: string
  /** human-readable display name, when known */
  name?: string
  /** scheme prefix this entry came from, e.g. "dk" */
  scheme: string
}

/**
 * Enumerate the design sources a scheme knows about. Optional — a scheme
 * with no `list` (e.g. a future `db:`) simply doesn't contribute to
 * `DesignSourceRegistry.list()`'s aggregate; it's still fully resolvable
 * via `resolve()`. Same contract as `DesignResolver`: **never throw**,
 * `console.warn` once per distinct failure, return `[]` on any failure.
 */
export type DesignLister = (
  ctx: DesignSourceContext
) => Promise<DesignSourceEntry[]>

export interface DesignSource {
  /** Scheme prefix without the trailing colon — e.g. "dk", "ws", "db". */
  scheme: string
  resolve: DesignResolver
  list?: DesignLister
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
  #listers = new Map<string, DesignLister>()
  #fallback: FallbackResolver | null = null

  register(source: DesignSource): void {
    this.#sources.set(source.scheme, source.resolve)
    if (source.list) {
      this.#listers.set(source.scheme, source.list)
    } else {
      this.#listers.delete(source.scheme)
    }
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

  /**
   * Enumerate every design source discoverable across all schemes that
   * expose a `list`. Schemes without one (no `list` registered) are simply
   * absent from the result — not an error. Aggregated result is sorted by
   * `(scheme, ref)` and de-duplicated by `ref` (two schemes may legitimately
   * point at the same underlying source — e.g. `ws:`/`kit:` both listing
   * the workspace's `_design/` folder).
   */
  async list(ctx: DesignSourceContext): Promise<DesignSourceEntry[]> {
    const seen = new Set<string>()
    const out: DesignSourceEntry[] = []
    for (const [scheme, lister] of this.#listers.entries()) {
      // Per-lister isolation: the DesignLister contract says listers should
      // never throw, but a misbehaving one (or an fs error surfacing through
      // a scheme lister) must not crash the whole aggregate — warn and skip
      // that scheme, matching the resolver's never-throw guarantee.
      let entries: DesignSourceEntry[]
      try {
        entries = await lister(ctx)
      } catch (err) {
        console.warn(
          `[canvakit-designkit] list() lister for scheme "${scheme}:" threw — skipping: ${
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

// ── Built-in listers ─────────────────────────────────────────────────

/**
 * `dk:` lister — every built-in preset from `@agstudio/design-kit/presets`.
 * Zero filesystem access (presets are inlined at build time).
 */
const dkLister: DesignLister = async () => {
  return getBuiltinPresets().map(preset => ({
    ref: `dk:${preset.id}`,
    name: preset.name,
    scheme: "dk",
  }))
}

/**
 * `ws:`/`kit:` lister — every `_design/*.md` file in the workspace,
 * surfaced as its canonical `kit:<slug>` ref (the `ws:` scheme can
 * resolve any workspace path, but `_design/` authored kits are what's
 * meaningfully "browsable" here). The only lister that touches disk.
 */
const kitLister: DesignLister = async ({ fs }) => {
  let entries: ReadonlyArray<FilesystemEntry>
  try {
    entries = await fs.readdir("_design")
  } catch (err) {
    console.warn(
      `[canvakit-designkit] Failed to list _design/: ${
        err instanceof Error ? err.message : String(err)
      }`
    )
    return []
  }

  const out: DesignSourceEntry[] = []
  for (const entry of entries) {
    if (entry.type === "directory" || !entry.name.endsWith(".md")) continue
    const slug = entry.name.slice(0, -".md".length)
    let name: string | undefined
    try {
      const source = await readText(fs, `_design/${entry.name}`)
      name = parseDesign(source).tokens.name
    } catch (err) {
      console.warn(
        `[canvakit-designkit] Failed to read name from _design/${entry.name}: ${
          err instanceof Error ? err.message : String(err)
        }`
      )
    }
    out.push({ ref: `kit:${slug}`, name: name ?? slug, scheme: "kit" })
  }
  return out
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
  registry.register({ scheme: "dk", resolve: dkResolver, list: dkLister })
  registry.register({ scheme: "ws", resolve: wsResolver, list: kitLister })
  registry.register({ scheme: "kit", resolve: kitResolver, list: kitLister })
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
