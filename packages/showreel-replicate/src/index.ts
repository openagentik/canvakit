/**
 * @canvakit/showreel-replicate — public barrel.
 *
 * Installs Replicate (gpt-image-2 → Files API anchor → seedance) as the
 * `replicate-anime` pluggable `VisualRenderer` for `@canvakit/showreel`, its
 * still/pre-render counterpart `replicate-anime-still` (image → exact-
 * duration mp4, no animation), an ID'd asset manifest the two share (and
 * `@agstudio/short-video-kit`'s storyboard helper reuses), and a
 * `RendererRegistry` vending all styles alongside the built-in `html-still`
 * and `agentic` ones by name — a new style plugs in with zero
 * `@canvakit/showreel` change.
 */

export {
  genImage,
  uploadAnchor,
  genVideo,
  replicateProvider,
  resolveReplicateApiKey,
  ReplicatePredictionError,
} from "./provider.js"
export type {
  ReplicateProvider,
  ReplicateProviderConfig,
  GenImageInput,
  GenImageResult,
  UploadAnchorResult,
  GenVideoInput,
  GenVideoResult,
} from "./provider.js"

export { replicateAnimeVisualRenderer, buildSplitScreenImagePrompt } from "./renderer.js"
export type { ReplicateAnimeVisualRendererConfig, ReplicateAnimeSceneData } from "./renderer.js"

export { replicateAnimeStillVisualRenderer } from "./still-renderer.js"
export type { ReplicateAnimeStillVisualRendererConfig } from "./still-renderer.js"

export type { ManifestStoreConfig } from "./scene-image.js"

export {
  createEmptyManifest,
  loadManifest,
  saveManifest,
  computeSourceHash,
  resolveImageAsset,
  editAsset,
  clearAssetStale,
  DEFAULT_IMAGE_MODEL,
} from "./manifest.js"
export type {
  AssetManifest,
  AssetManifestEntry,
  ResolveImageAssetInput,
  ResolveImageAssetResult,
  EditAssetOverrides,
  EditAssetOptions,
} from "./manifest.js"

export {
  RendererRegistry,
  createDefaultRendererRegistry,
  defaultRendererRegistry,
  resolveReelStyle,
} from "./registry.js"
export type { ReelStyle } from "./registry.js"
