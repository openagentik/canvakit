/**
 * @canvakit/showreel-replicate — the ID'd asset manifest.
 *
 * A human-addressable index (`<projectDir>/assets.json`) over the
 * content-addressed Replicate images this package generates: a stable id
 * (e.g. "beat-03", or "beat-03-panel2" for a sub-asset) maps to
 * `{ prompt, refs, model, filePath, sourceHash, ... }`. `resolveImageAsset`
 * is the reuse gate every `genImage` call goes through — a Replicate call
 * only happens when no entry exists for the id, or its `sourceHash`
 * (prompt+refs+model) no longer matches what's stored. `editAsset` lets a
 * human regenerate exactly one entry by id, without touching any other
 * asset, and marks it `stale` so the render pipeline knows a clip produced
 * from the pre-edit image needs redoing.
 *
 * This is the NAMED index; `cachingVisualRenderer` (`@canvakit/showreel`'s
 * `renderer/cache.js`) stays the underlying content-addressed BYTE store
 * for whole rendered clips — the two are independent, complementary layers.
 */

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import type { GenImageInput, ReplicateProvider, ReplicateProviderConfig } from "./provider.js"

/** The image model `resolveImageAsset`/`editAsset` assume when the caller doesn't say otherwise. */
export const DEFAULT_IMAGE_MODEL = "openai/gpt-image-2"

export interface AssetManifestEntry {
  /** stable, human-addressable id — e.g. "beat-03" or "beat-03-panel2". Never an opaque hash. */
  id: string
  /** the ShowreelConfig timeline item this asset belongs to. */
  beatId: string
  kind: "image"
  prompt: string
  refs: string[]
  model: string
  /** absolute path to the generated PNG on disk. */
  filePath: string
  /** the Replicate output URL from the generating prediction (expires ~1h — `filePath` is the durable copy). */
  replicateUrl?: string
  createdAt: string
  /** content hash over prompt+refs+model — the reuse/invalidation key. */
  sourceHash: string
  /** set by `editAsset` — the image itself is current, but a clip rendered before this edit is not. */
  stale?: boolean
}

export interface AssetManifest {
  version: 1
  assets: Record<string, AssetManifestEntry>
}

export function createEmptyManifest(): AssetManifest {
  return { version: 1, assets: {} }
}

/** Read a manifest from disk. A missing file yields a fresh empty manifest — never throws on ENOENT. */
export function loadManifest(path: string): AssetManifest {
  try {
    const raw = readFileSync(path, "utf8")
    const parsed = JSON.parse(raw) as Partial<AssetManifest>
    return { version: 1, assets: parsed.assets ?? {} }
  } catch (err) {
    if (isEnoent(err)) return createEmptyManifest()
    throw err
  }
}

/** Persist a manifest to disk, creating its parent directory as needed. */
export function saveManifest(path: string, manifest: AssetManifest): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
}

function isEnoent(err: unknown): boolean {
  return err instanceof Error && (err as NodeJS.ErrnoException).code === "ENOENT"
}

/** Content hash over exactly what determines an image's pixels — prompt + refs + model. */
export function computeSourceHash(input: { prompt: string; refs: string[]; model: string }): string {
  const payload = JSON.stringify({ prompt: input.prompt, refs: input.refs, model: input.model })
  return createHash("sha256").update(payload).digest("hex")
}

export interface ResolveImageAssetInput {
  manifest: AssetManifest
  /** stable, human-addressable id — e.g. "beat-03" or "beat-03-panel2". */
  id: string
  beatId: string
  prompt: string
  refs?: string[]
  model?: string
  provider: Pick<ReplicateProvider, "genImage">
  providerConfig?: ReplicateProviderConfig
  /** directory a freshly generated PNG is written to. */
  outDir: string
}

export interface ResolveImageAssetResult {
  entry: AssetManifestEntry
  buffer: Buffer
  /** true when an existing manifest entry's `sourceHash` matched — zero `genImage` calls were made. */
  reused: boolean
}

/**
 * The manifest-aware reuse gate `genImage` calls go through: an id whose
 * stored `sourceHash` still matches (and whose file still exists) is served
 * straight off disk — zero Replicate calls. Anything else generates once
 * and upserts the entry.
 */
export async function resolveImageAsset(input: ResolveImageAssetInput): Promise<ResolveImageAssetResult> {
  const refs = input.refs ?? []
  const model = input.model ?? DEFAULT_IMAGE_MODEL
  const sourceHash = computeSourceHash({ prompt: input.prompt, refs, model })

  const existing = input.manifest.assets[input.id]
  if (existing && existing.sourceHash === sourceHash && existsSync(existing.filePath)) {
    return { entry: existing, buffer: readFileSync(existing.filePath), reused: true }
  }

  const genInput: GenImageInput = { prompt: input.prompt, refs: refs.length ? refs : undefined }
  const image = await input.provider.genImage(genInput, input.providerConfig)

  mkdirSync(input.outDir, { recursive: true })
  const filePath = join(input.outDir, `${input.id}.png`)
  writeFileSync(filePath, image.buffer)

  const entry: AssetManifestEntry = {
    id: input.id,
    beatId: input.beatId,
    kind: "image",
    prompt: input.prompt,
    refs,
    model,
    filePath,
    replicateUrl: image.url,
    createdAt: new Date().toISOString(),
    sourceHash,
    stale: false,
  }
  input.manifest.assets[input.id] = entry
  return { entry, buffer: image.buffer, reused: false }
}

export interface EditAssetOverrides {
  imagePrompt?: string
  refs?: string[]
}

export interface EditAssetOptions {
  provider: Pick<ReplicateProvider, "genImage">
  providerConfig?: ReplicateProviderConfig
  /** directory the regenerated PNG is written to. Defaults to the existing entry's own directory. */
  outDir?: string
}

/**
 * Regenerate exactly ONE asset by id — the only `genImage` call this makes
 * — and upsert its entry (new prompt/refs/sourceHash/file). Every other
 * manifest entry is left untouched. Marks the entry `stale: true`: the
 * image is now current, but a clip rendered from the pre-edit image is not,
 * so the render pipeline should redo that beat's clip on its next pass.
 */
export async function editAsset(
  manifest: AssetManifest,
  id: string,
  overrides: EditAssetOverrides,
  opts: EditAssetOptions
): Promise<AssetManifestEntry> {
  const existing = manifest.assets[id]
  if (!existing) {
    throw new Error(`editAsset: no asset "${id}" in the manifest — resolveImageAsset it at least once first.`)
  }

  const prompt = overrides.imagePrompt ?? existing.prompt
  const refs = overrides.refs ?? existing.refs
  const sourceHash = computeSourceHash({ prompt, refs, model: existing.model })

  const genInput: GenImageInput = { prompt, refs: refs.length ? refs : undefined }
  const image = await opts.provider.genImage(genInput, opts.providerConfig)

  const outDir = opts.outDir ?? dirname(existing.filePath)
  mkdirSync(outDir, { recursive: true })
  const filePath = join(outDir, `${id}.png`)
  writeFileSync(filePath, image.buffer)

  const entry: AssetManifestEntry = {
    ...existing,
    prompt,
    refs,
    filePath,
    replicateUrl: image.url,
    createdAt: new Date().toISOString(),
    sourceHash,
    stale: true,
  }
  manifest.assets[id] = entry
  return entry
}

/** Clear an entry's `stale` marker once its downstream clip has been redone. */
export function clearAssetStale(manifest: AssetManifest, id: string): void {
  const existing = manifest.assets[id]
  if (existing) existing.stale = false
}
