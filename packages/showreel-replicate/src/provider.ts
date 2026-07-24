/**
 * @canvakit/showreel-replicate — the Replicate provider primitives.
 *
 * Ports `.claude/skills/agentik-pitch-video/gen.mjs`'s `gen` / `video` /
 * `upload` verbs to plain in-process async functions: `genImage`
 * (openai/gpt-image-2, 16:9/high/png, `input_images` for cast/face
 * coherence), `uploadAnchor` (Replicate Files API — `replicate.delivery`
 * output URLs expire ~1h, so a cast/face anchor is re-hosted to survive a
 * multi-beat run), `genVideo` (bytedance/seedance-2.0, image→video,
 * `generate_audio:false`). The gen.mjs nohup/detached/logfile choreography
 * existed only because the cowork Bash sandbox blocks outbound network
 * (`gen.mjs:5-12`); this runs in the host node process, so it's dropped.
 * The `poll()` loop stays — Replicate predictions are inherently async.
 */

import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"

const DEFAULT_POLL_INTERVAL_MS = 3500
const DEFAULT_IMAGE_TIMEOUT_MS = 180_000
const DEFAULT_VIDEO_TIMEOUT_MS = 600_000
const IMAGE_MODEL = "openai/gpt-image-2"
const VIDEO_MODEL = "bytedance/seedance-2.0"

export interface ReplicateProviderConfig {
  /** Overrides REPLICATE_API_TOKEN / REPLICATE_AI_API_KEY / .envrc resolution. */
  apiKey?: string
  pollIntervalMs?: number
  imageTimeoutMs?: number
  videoTimeoutMs?: number
}

export interface GenImageInput {
  prompt: string
  /** stable anchor URLs (cast/face lock) — passed as `input_images`. */
  refs?: string[]
}

export interface GenImageResult {
  /** the generated image bytes (png). */
  buffer: Buffer
  /** replicate.delivery output URL — expires ~1h, re-host via `uploadAnchor`. */
  url: string
}

export interface UploadAnchorResult {
  /** stable Files API URL, usable as `input_images` / `image` across beats. */
  url: string
}

export interface GenVideoInput {
  /** the anchor image URL (from `uploadAnchor`) driving the animation. */
  imageUrl: string
  prompt: string
  resolution?: string
}

export interface GenVideoResult {
  /** the generated clip bytes (mp4). */
  buffer: Buffer
  url: string
}

/** The provider surface `replicateAnimeVisualRenderer` depends on — injectable for tests. */
export interface ReplicateProvider {
  genImage(input: GenImageInput, config?: ReplicateProviderConfig): Promise<GenImageResult>
  uploadAnchor(buffer: Buffer, filename: string, config?: ReplicateProviderConfig): Promise<UploadAnchorResult>
  genVideo(input: GenVideoInput, config?: ReplicateProviderConfig): Promise<GenVideoResult>
}

/** Raised when a Replicate prediction fails, is canceled, or times out. */
export class ReplicatePredictionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ReplicatePredictionError"
  }
}

/** Resolution order: explicit config → env vars → the nearest `.envrc` walking up from cwd. */
export function resolveReplicateApiKey(config?: ReplicateProviderConfig): string {
  if (config?.apiKey) return config.apiKey
  if (process.env.REPLICATE_API_TOKEN) return process.env.REPLICATE_API_TOKEN
  if (process.env.REPLICATE_AI_API_KEY) return process.env.REPLICATE_AI_API_KEY

  const envrc = findEnvrc(process.cwd())
  if (envrc) {
    const text = readFileSync(envrc, "utf8")
    const match = /REPLICATE(?:_AI)?_API_(?:TOKEN|KEY)[=: ]+['"]?([A-Za-z0-9_]+)/.exec(text)
    if (match?.[1]) return match[1]
  }

  throw new Error(
    "resolveReplicateApiKey: no Replicate key — set REPLICATE_API_TOKEN / REPLICATE_AI_API_KEY, " +
      "pass config.apiKey, or add one to a .envrc."
  )
}

function findEnvrc(start: string): string | null {
  let dir = start
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, ".envrc")
    try {
      readFileSync(candidate, "utf8")
      return candidate
    } catch {
      // not found at this level — keep walking up
    }
    const up = dirname(dir)
    if (up === dir) break
    dir = up
  }
  return null
}

interface ReplicatePrediction {
  id: string
  status: "starting" | "processing" | "succeeded" | "failed" | "canceled"
  output?: unknown
  error?: unknown
  urls: { get: string }
}

async function poll(
  getUrl: string,
  apiKey: string,
  maxMs: number,
  pollIntervalMs: number
): Promise<ReplicatePrediction> {
  const deadline = Date.now() + maxMs
  for (;;) {
    if (Date.now() > deadline) {
      throw new ReplicatePredictionError(`poll: timed out after ${String(maxMs)}ms waiting on ${getUrl}`)
    }
    await sleep(pollIntervalMs)
    const response = await fetch(getUrl, { headers: { Authorization: `Bearer ${apiKey}` } })
    const pred = (await response.json()) as ReplicatePrediction
    if (pred.status === "succeeded" || pred.status === "failed" || pred.status === "canceled") {
      return pred
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

/** Create a prediction, poll it to completion, and download its output bytes. */
async function runPrediction(
  model: string,
  input: Record<string, unknown>,
  apiKey: string,
  maxMs: number,
  pollIntervalMs: number
): Promise<{ buffer: Buffer; url: string }> {
  const createResponse = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ input }),
  })
  if (!createResponse.ok) {
    const body = await createResponse.text().catch(() => "")
    throw new ReplicatePredictionError(
      `runPrediction: ${model} create failed (${String(createResponse.status)}): ${body.slice(0, 1000)}`
    )
  }
  const created = (await createResponse.json()) as ReplicatePrediction
  const pred = await poll(created.urls.get, apiKey, maxMs, pollIntervalMs)

  if (pred.status !== "succeeded") {
    throw new ReplicatePredictionError(
      `runPrediction: ${model} prediction ${pred.status} — ${JSON.stringify(pred.error ?? pred).slice(0, 1000)}`
    )
  }

  const url = Array.isArray(pred.output) ? (pred.output[0] as string) : (pred.output as string)
  const download = await fetch(url)
  if (!download.ok) {
    throw new ReplicatePredictionError(
      `runPrediction: downloading ${model} output failed (${String(download.status)})`
    )
  }
  const buffer = Buffer.from(await download.arrayBuffer())
  return { buffer, url }
}

/** `genImage` — openai/gpt-image-2, 16:9/high/png, `input_images` for cast/face coherence. */
export async function genImage(
  input: GenImageInput,
  config: ReplicateProviderConfig = {}
): Promise<GenImageResult> {
  const apiKey = resolveReplicateApiKey(config)
  const modelInput: Record<string, unknown> = {
    prompt: input.prompt,
    aspect_ratio: "16:9",
    quality: "high",
    output_format: "png",
  }
  if (input.refs?.length) modelInput.input_images = input.refs

  const { buffer, url } = await runPrediction(
    IMAGE_MODEL,
    modelInput,
    apiKey,
    config.imageTimeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS,
    config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  )
  return { buffer, url }
}

/** `uploadAnchor` — Replicate Files API (multipart), re-hosts a local image to a stable URL. */
export async function uploadAnchor(
  buffer: Buffer,
  filename: string,
  config: ReplicateProviderConfig = {}
): Promise<UploadAnchorResult> {
  const apiKey = resolveReplicateApiKey(config)
  const mime = filename.endsWith(".png")
    ? "image/png"
    : filename.endsWith(".jpg") || filename.endsWith(".jpeg")
      ? "image/jpeg"
      : "application/octet-stream"

  const form = new FormData()
  form.append("content", new Blob([new Uint8Array(buffer)], { type: mime }), filename)

  const response = await fetch("https://api.replicate.com/v1/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  })
  if (!response.ok) {
    const body = await response.text().catch(() => "")
    throw new ReplicatePredictionError(`uploadAnchor: upload failed (${String(response.status)}): ${body.slice(0, 800)}`)
  }
  const parsed = (await response.json()) as { urls?: { get?: string } }
  const url = parsed.urls?.get
  if (!url) {
    throw new ReplicatePredictionError("uploadAnchor: response had no urls.get")
  }
  return { url }
}

/** `genVideo` — bytedance/seedance-2.0, image→video, `duration:5`, `generate_audio:false`. */
export async function genVideo(
  input: GenVideoInput,
  config: ReplicateProviderConfig = {}
): Promise<GenVideoResult> {
  const apiKey = resolveReplicateApiKey(config)
  const modelInput: Record<string, unknown> = {
    image: input.imageUrl,
    prompt: input.prompt,
    duration: 5,
    resolution: input.resolution ?? "480p",
    aspect_ratio: "adaptive",
    generate_audio: false,
  }

  const { buffer, url } = await runPrediction(
    VIDEO_MODEL,
    modelInput,
    apiKey,
    config.videoTimeoutMs ?? DEFAULT_VIDEO_TIMEOUT_MS,
    config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  )
  return { buffer, url }
}

/** The real Replicate provider — `genImage`/`uploadAnchor`/`genVideo` bound together. */
export const replicateProvider: ReplicateProvider = { genImage, uploadAnchor, genVideo }
