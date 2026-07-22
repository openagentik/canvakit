/**
 * @canvakit/designkit — optional designkit bridge for canvakit.
 *
 * Opt-in. Canvakit core has zero designkit dependency; this package
 * is the only seam. Wire it up at render time:
 *
 *   import { render } from "@canvakit/core"
 *   import { designkitExtension } from "@canvakit/designkit"
 *
 *   await render({
 *     template,
 *     filesystem,
 *     extensions: [designkitExtension()],
 *   })
 */

export {
  loadActiveDesign,
  type LoadActiveDesignOptions,
} from "./active-design.js"
export {
  designkitExtension,
  type DesignkitExtensionOptions,
  type FamilyRequest,
  type FetchedFontFace,
  type FetchFontFaces,
  type FontMode,
} from "./context-extension.js"
export { defaultGoogleFontsFetcher } from "./google-fonts-fetcher.js"
export {
  tailwindBridgeExtension,
  type TailwindBridgeExtensionOptions,
} from "./tailwind-bridge.js"
export {
  DesignSourceRegistry,
  defaultRegistry,
  createDefaultRegistry,
  type DesignArtifact,
  type DesignResolver,
  type DesignSource,
  type DesignSourceContext,
  type DesignSourceEntry,
  type DesignLister,
} from "./registry.js"
