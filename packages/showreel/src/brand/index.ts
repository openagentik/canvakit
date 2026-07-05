/**
 * @canvakit/showreel — brand resolution.
 *
 * Re-exports the pieces of `@canvakit/designkit`'s registry that a caller
 * needs to *discover* or *resolve* a brand ref (`defaultRegistry`,
 * `DesignSourceRegistry`, `DesignSourceEntry`, `DesignSourceContext`)
 * alongside `resolveBrand` itself — so downstream packages (e.g.
 * `@canvakit/cli`'s `design list` command) depend on `@canvakit/showreel`
 * only, rather than adding a second direct dependency on designkit.
 */

export { resolveBrand, type ResolveBrandContext } from "./resolve.js"
export { createLocalFs } from "./node-fs.js"

export {
  defaultRegistry,
  DesignSourceRegistry,
  createDefaultRegistry,
  type DesignArtifact,
  type DesignResolver,
  type DesignSource,
  type DesignSourceContext,
  type DesignSourceEntry,
  type DesignLister,
} from "@canvakit/designkit"
