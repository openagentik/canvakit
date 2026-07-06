/**
 * `critic-vision` — the real LLM vision critic for the refine loop.
 *
 * A `RefineCritic` that hands the render's PNG preview to a vision model along
 * with the plugin's rubric + editableScope, and parses back a bounded verdict
 * (done + notes + edits). Kept in its own module (a separate subpath export)
 * so importing `@canvakit/agent` never loads an LLM client — you opt in with
 * `import { createVisionCritic } from "@canvakit/agent/critic-vision"`.
 *
 * The model call is INJECTABLE (`complete`) so this is unit-testable with no
 * network; a lazy Anthropic default ships for the common case. Every proposed
 * edit is filtered to `editableScope.fields` before being returned — the critic
 * can never widen its own mandate past what the plugin declared safe.
 */

import { z } from "zod"
import type { Edit, EditScope, RubricItem } from "./types.js"
import type { CritiqueResult, RefineCritic } from "./critic.js"

/** A single vision completion: the PNG (base64) + a text prompt → the model's raw text. */
export type VisionComplete = (args: {
  pngBase64: string
  mediaType: "image/png"
  prompt: string
}) => Promise<string>

export interface VisionCriticOptions {
  /** Inject the model call (tests, a custom gateway). Omit to use the Anthropic default. */
  complete?: VisionComplete
  /** Model id for the Anthropic default. Default `claude-sonnet-5`. */
  model?: string
  /** API key for the Anthropic default. Falls back to `ANTHROPIC_API_KEY`. */
  apiKey?: string
  /** Hard cap on edits accepted per pass (after scope-filtering). Default 6. */
  maxEdits?: number
}

const verdictSchema = z.object({
  done: z.boolean(),
  notes: z.string().default(""),
  edits: z
    .array(
      z.object({
        path: z.string().min(1),
        value: z.unknown(),
        reason: z.string().optional(),
      })
    )
    .default([]),
})

/** Extract the first JSON object from a model reply (tolerates ```json fences / prose). */
function extractJson(text: string): unknown {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) {
    throw new Error(`no JSON object in model reply: ${text.slice(0, 200)}`)
  }
  return JSON.parse(text.slice(start, end + 1))
}

/** True when `path` targets a field the plugin declared editable (exact or sub-path). */
function inScope(path: string, scope: EditScope): boolean {
  return scope.fields.some(f => path === f || path.startsWith(`${f}.`))
}

function buildPrompt(rubric: RubricItem[], scope: EditScope): string {
  const rubricLines = rubric
    .map(r => `- [${r.id}] ${r.criterion}${r.weight ? ` (weight ${r.weight})` : ""}`)
    .join("\n")
  return [
    "You are a design critic for a rendered document. The attached PNG is the current render.",
    "Judge it AGAINST THIS RUBRIC (most important first):",
    rubricLines,
    "",
    "You may propose edits ONLY to these fields (nothing else — content/data is off-limits):",
    `  ${scope.fields.join(", ")}`,
    scope.notes ? `Boundary: ${scope.notes}` : "",
    "",
    "Common levers: `variables.density` is a page zoom (1 = current; set 0.90–0.97 to shrink",
    "content so it fits ONE page when it overflows; never above 1). `design` swaps the",
    "designkit; `fonts` is link|embed|none; `photo` is a data-URI.",
    "",
    "Reply with STRICT JSON only, no prose, no code fence:",
    '{ "done": boolean, "notes": string, "edits": [ { "path": string, "value": any, "reason": string } ] }',
    "Set done:true (and edits:[]) when the render already satisfies the rubric. Otherwise",
    "propose the FEWEST edits that move it toward the rubric. Every path MUST be one of the",
    "allowed fields above.",
  ]
    .filter(Boolean)
    .join("\n")
}

/** The Anthropic default `complete` — lazily imports the SDK so it's only needed when used. */
function anthropicComplete(model: string, apiKey?: string): VisionComplete {
  return async ({ pngBase64, mediaType, prompt }) => {
    const key = apiKey ?? process.env.ANTHROPIC_API_KEY
    if (!key) {
      throw new Error(
        "createVisionCritic: no `complete` injected and ANTHROPIC_API_KEY is unset — " +
          "supply an apiKey, set the env var, or inject your own `complete`."
      )
    }
    const { default: Anthropic } = await import("@anthropic-ai/sdk")
    const client = new Anthropic({ apiKey: key })
    const res = await client.messages.create({
      model,
      max_tokens: 1024,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: pngBase64 } },
            { type: "text", text: prompt },
          ],
        },
      ],
    })
    return res.content
      .map(block => (block.type === "text" ? block.text : ""))
      .join("")
  }
}

/**
 * Build a vision `RefineCritic`. Pass `complete` to inject the model call
 * (tests / a gateway), or rely on the lazy Anthropic default.
 */
export function createVisionCritic(opts: VisionCriticOptions = {}): RefineCritic {
  const complete =
    opts.complete ?? anthropicComplete(opts.model ?? "claude-sonnet-5", opts.apiKey)
  const maxEdits = opts.maxEdits ?? 6

  return {
    async critique(
      preview: Buffer,
      rubric: RubricItem[],
      editableScope: EditScope
    ): Promise<CritiqueResult> {
      const raw = await complete({
        pngBase64: preview.toString("base64"),
        mediaType: "image/png",
        prompt: buildPrompt(rubric, editableScope),
      })

      let parsed: z.infer<typeof verdictSchema>
      try {
        parsed = verdictSchema.parse(extractJson(raw))
      } catch (err) {
        // A malformed verdict must not crash the loop — treat as "no confident
        // judgement": stop refining rather than apply garbage.
        return {
          done: true,
          edits: [],
          notes: `vision-critic: unparseable verdict, stopping. ${
            err instanceof Error ? err.message : String(err)
          }`,
        }
      }

      const kept: Edit[] = []
      const dropped: string[] = []
      for (const e of parsed.edits) {
        if (inScope(e.path, editableScope) && kept.length < maxEdits) {
          kept.push(e.reason !== undefined ? { path: e.path, value: e.value, reason: e.reason } : { path: e.path, value: e.value })
        } else {
          dropped.push(e.path)
        }
      }

      const note =
        parsed.notes +
        (dropped.length > 0 ? ` [dropped out-of-scope edits: ${dropped.join(", ")}]` : "")
      // Converge whenever there is nothing actionable to apply — whether the
      // model said done, proposed no edits, or every edit was out of scope.
      // Otherwise the loop would re-render an identical artifact until maxRounds.
      const done = parsed.done || kept.length === 0
      return { done, edits: done ? [] : kept, notes: note }
    },
  }
}
