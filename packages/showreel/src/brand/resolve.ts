/**
 * `resolveBrand` — the one seam where `@canvakit/showreel` depends on
 * `@canvakit/designkit`. Turns the config's `brand` field (an inline
 * `Brand` object, or a design ref string like `"dk:heritage"`) into a
 * concrete `Brand` every stage (html-still renderer, agentic brief) can
 * consume without knowing about design refs at all.
 */

import { defaultRegistry, type DesignSourceContext } from "@canvakit/designkit"

import type { Brand } from "../core/index.js"

/** Context a ref resolution needs — currently just the filesystem, for
 *  `ws:`/`kit:` refs. Re-export of designkit's own context shape so
 *  callers don't need a second import for the same thing. */
export type ResolveBrandContext = DesignSourceContext

/**
 * Resolve the config's `brand` field into a concrete `Brand`.
 *
 * - A `Brand` object is returned as-is (identity — the common,
 *   backward-compatible case).
 * - A string is treated as a design ref (`dk:`/`ws:`/`kit:` or the
 *   registry's fallback path shorthand) and resolved via
 *   `@canvakit/designkit`'s `defaultRegistry`. The resolved
 *   `DesignArtifact`'s flat `tokens.colors` map becomes `Brand.tokens`
 *   (the same flat shape `Brand.tokens` already used — `accent`,
 *   `background`, …), and `fonts` (when the source ships any) threads
 *   straight through so the agentic brief can prescribe exact faces.
 *
 * Throws a readable error when the ref doesn't resolve — an unknown
 * brand ref is a config mistake the caller should see immediately, not
 * a silent empty brand.
 */
export async function resolveBrand(
  input: Brand | string,
  ctx: ResolveBrandContext
): Promise<Brand> {
  if (typeof input !== "string") return input

  const artifact = await defaultRegistry.resolve(input, ctx)
  if (!artifact) {
    throw new Error(
      `brand ref "${input}" unresolved — no design source matched, or resolution ` +
        "failed (see prior console.warn for the reason). Use a scheme prefix " +
        "(dk:/ws:/kit:) that resolves, or pass an inline Brand object instead."
    )
  }

  const brand: Brand = { preset: input, tokens: artifact.tokens.colors }
  if (artifact.fonts) brand.fonts = artifact.fonts
  return brand
}
