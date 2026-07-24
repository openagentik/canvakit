/**
 * `genImage` / `uploadAnchor` / `genVideo` against a stubbed `fetch` — no
 * real Replicate network call. Asserts the request shape (model, prompt,
 * input_images, duration/resolution) and the create→poll→download flow.
 */

import { afterEach, describe, expect, it, vi } from "vitest"

import { genImage, genVideo, ReplicatePredictionError, uploadAnchor } from "../provider.js"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

describe("genImage", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("creates a gpt-image-2 prediction with input_images, polls it, and downloads the output", async () => {
    const fakeFetch = vi.fn(async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      if (url === "https://api.replicate.com/v1/models/openai/gpt-image-2/predictions") {
        expect(init?.method).toBe("POST")
        const body = JSON.parse(String(init?.body)) as { input: Record<string, unknown> }
        expect(body.input.prompt).toBe("a hero anime frame")
        expect(body.input.aspect_ratio).toBe("16:9")
        expect(body.input.quality).toBe("high")
        expect(body.input.input_images).toEqual(["https://anchor/cast.png"])
        return jsonResponse({
          id: "pred-1",
          status: "starting",
          urls: { get: "https://api.replicate.com/v1/predictions/pred-1" },
        })
      }
      if (url === "https://api.replicate.com/v1/predictions/pred-1") {
        return jsonResponse({
          id: "pred-1",
          status: "succeeded",
          output: "https://replicate.delivery/out.png",
          urls: { get: url },
        })
      }
      if (url === "https://replicate.delivery/out.png") {
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 })
      }
      throw new Error(`unexpected fetch url: ${url}`)
    })
    vi.stubGlobal("fetch", fakeFetch)

    const result = await genImage(
      { prompt: "a hero anime frame", refs: ["https://anchor/cast.png"] },
      { apiKey: "test-key", pollIntervalMs: 1 }
    )

    expect(result.url).toBe("https://replicate.delivery/out.png")
    expect(result.buffer).toEqual(Buffer.from([1, 2, 3]))
  })

  it("throws ReplicatePredictionError when the prediction fails", async () => {
    const fakeFetch = vi.fn(async (input: string | URL): Promise<Response> => {
      const url = String(input)
      if (url.endsWith("/predictions")) {
        return jsonResponse({ id: "pred-2", status: "starting", urls: { get: "https://api.replicate.com/v1/predictions/pred-2" } })
      }
      return jsonResponse({ id: "pred-2", status: "failed", error: "model exploded", urls: { get: url } })
    })
    vi.stubGlobal("fetch", fakeFetch)

    await expect(
      genImage({ prompt: "x" }, { apiKey: "test-key", pollIntervalMs: 1 })
    ).rejects.toThrow(ReplicatePredictionError)
  })
})

describe("uploadAnchor", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("POSTs to the Files API and returns the stable anchor URL", async () => {
    const fakeFetch = vi.fn(async (input: string | URL, init?: RequestInit): Promise<Response> => {
      expect(String(input)).toBe("https://api.replicate.com/v1/files")
      expect(init?.method).toBe("POST")
      return jsonResponse({ urls: { get: "https://api.replicate.com/v1/files/fake-anchor" } })
    })
    vi.stubGlobal("fetch", fakeFetch)

    const result = await uploadAnchor(Buffer.from("fake-png-bytes"), "beat-01.png", { apiKey: "test-key" })
    expect(result.url).toBe("https://api.replicate.com/v1/files/fake-anchor")
  })
})

describe("genVideo", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("creates a seedance prediction with duration:5 and generate_audio:false", async () => {
    const fakeFetch = vi.fn(async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      if (url === "https://api.replicate.com/v1/models/bytedance/seedance-2.0/predictions") {
        const body = JSON.parse(String(init?.body)) as { input: Record<string, unknown> }
        expect(body.input.image).toBe("https://api.replicate.com/v1/files/fake-anchor")
        expect(body.input.duration).toBe(5)
        expect(body.input.generate_audio).toBe(false)
        return jsonResponse({ id: "pred-3", status: "starting", urls: { get: "https://api.replicate.com/v1/predictions/pred-3" } })
      }
      if (url === "https://api.replicate.com/v1/predictions/pred-3") {
        return jsonResponse({ id: "pred-3", status: "succeeded", output: "https://replicate.delivery/out.mp4", urls: { get: url } })
      }
      if (url === "https://replicate.delivery/out.mp4") {
        return new Response(new Uint8Array([9, 9, 9]), { status: 200 })
      }
      throw new Error(`unexpected fetch url: ${url}`)
    })
    vi.stubGlobal("fetch", fakeFetch)

    const result = await genVideo(
      { imageUrl: "https://api.replicate.com/v1/files/fake-anchor", prompt: "slow pan left" },
      { apiKey: "test-key", pollIntervalMs: 1 }
    )
    expect(result.url).toBe("https://replicate.delivery/out.mp4")
    expect(result.buffer).toEqual(Buffer.from([9, 9, 9]))
  })
})
