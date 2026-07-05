/**
 * @canvakit/showreel-agentic — the brief.
 *
 * `buildBrief` is the pure function that turns a `SceneItem` + `Brand` +
 * timeline neighbors into the `SceneBrief` a `SceneAgent` drives. The
 * rendered prompt splits CONTEXT (per-scene: brand, intent, duration,
 * neighbors, paths — data that changes every call) from METHOD (durable:
 * author→capture→critique→iterate→encode→report, identical for every scene)
 * — the method lives once in `scene-kit/SKILL.md`, and this prompt only
 * points at it. Stays pure and unit-testable — no I/O.
 */

import { dirname, join } from "node:path"

import type { Brand, SceneItem } from "@canvakit/showreel"

import { resolveSceneKitDir } from "./scene-kit.js"

/** Timeline context either side of the scene being authored. */
export interface SceneNeighbors {
  prev?: SceneItem
  next?: SceneItem
}

/** Everything one `SceneAgent.run` call needs to produce a scene clip. */
export interface SceneBrief {
  /** absolute path the agent MUST write the final mp4 to */
  outPath: string
  /** scratch dir for the agent to author html/screenshots in */
  workdir: string
  /** absolute path the agent MUST write its scene-kit `result.json` self-report to */
  resultPath: string
  /** the clip's required exact duration, in ms */
  durationMs: number
  item: SceneItem
  brand: Brand
  /** timeline context either side of this scene */
  neighbors?: SceneNeighbors
  /** self-critique iteration cap */
  maxRounds: number
  /** the rendered natural-language prompt handed to the agent session */
  prompt: string
}

export interface BuildBriefOptions {
  /** absolute path the agent must write the final mp4 to */
  outPath: string
  /** scratch dir for the agent's own workspace */
  workdir: string
  /** timeline context either side of this scene */
  neighbors?: SceneNeighbors
  /** self-critique iteration cap — default 3 */
  maxRounds?: number
}

const DEFAULT_MAX_ROUNDS = 3
const RESULT_FILENAME = "result.json"

/** Build the `SceneBrief` (context + prompt) for one scene. Pure — no I/O. */
export function buildBrief(item: SceneItem, brand: Brand, opts: BuildBriefOptions): SceneBrief {
  const maxRounds = opts.maxRounds ?? DEFAULT_MAX_ROUNDS
  const durationMs = item.duration
  const resultPath = join(dirname(opts.outPath), RESULT_FILENAME)

  const brief: SceneBrief = {
    outPath: opts.outPath,
    workdir: opts.workdir,
    resultPath,
    durationMs,
    item,
    brand,
    neighbors: opts.neighbors,
    maxRounds,
    prompt: "",
  }
  brief.prompt = renderPrompt(brief)
  return brief
}

function renderPrompt(brief: SceneBrief): string {
  const { item, brand, neighbors, durationMs, maxRounds, outPath, resultPath } = brief

  const accent = brand.tokens.accent ?? "(no accent override — use the preset default)"
  const tokenLines = Object.entries(brand.tokens)
    .map(([key, value]) => `    - ${key}: ${value}`)
    .join("\n")
  const brandBlock = [
    `  - preset: ${brand.preset ?? "(none)"}`,
    `  - accent: ${accent}`,
    tokenLines.length > 0 ? `  - tokens:\n${tokenLines}` : "  - tokens: (none)",
  ].join("\n")

  const fontsBlock = renderFontsBlock(brand.fonts)

  const dataBlock =
    Object.keys(item.data).length > 0
      ? Object.entries(item.data)
          .map(([key, value]) => `    - ${key}: ${JSON.stringify(value)}`)
          .join("\n")
      : "    (no scene data)"

  const prevBlock = neighbors?.prev ? describeNeighbor(neighbors.prev) : "(none — this is the opening scene)"
  const nextBlock = neighbors?.next ? describeNeighbor(neighbors.next) : "(none — this is the closing scene)"

  const kitDir = resolveSceneKitDir()

  return `You are designing ONE scene of a pitch showreel.

Context:
- brand:
${brandBlock}${fontsBlock}
- this scene's intent:
  - template hint: ${item.template}
  - id: ${item.id}
  - data:
${dataBlock}
- it plays for exactly ${durationMs}ms
- the scene before this one: ${prevBlock}
- the scene after this one: ${nextBlock}
Make this scene feel part of that sequence, not an island.

Method: follow ${join(kitDir, "SKILL.md")} exactly — it covers authoring,
using ${join(kitDir, "capture.mjs")} to screenshot + critique your own
render, iterating, and the exact-duration encode recipe in
${join(kitDir, "encode.md")}.

Write the final clip to EXACTLY this path: ${outPath}
Write your scene-kit self-report (including \`fontsEmbedded\`) to EXACTLY this path: ${resultPath}
maxRounds: ${maxRounds}`
}

/**
 * Render the fonts block when the brand prescribes explicit faces —
 * empty string (no block at all) when it doesn't, so a brand with no
 * `fonts` falls back entirely to scene-kit's existing offline rule
 * (embed-or-drop-to-system-font).
 */
function renderFontsBlock(fonts: Brand["fonts"]): string {
  if (!fonts || fonts.length === 0) return ""
  const lines = fonts.map(font => {
    const weights = font.weights?.length ? ` weights=[${font.weights.join(", ")}]` : ""
    const href = font.href ? ` href=${font.href}` : ""
    return `    - ${font.family}${weights}${href}`
  })
  return `\n- fonts — EMBED THESE EXACTLY as base64 woff2 data-URIs. Do NOT pick your own. Do NOT @import.\n${lines.join("\n")}`
}

function describeNeighbor(neighbor: SceneItem): string {
  const title = neighbor.data.title
  const label = typeof title === "string" && title.length > 0 ? title : neighbor.id
  return `"${label}" (template: ${neighbor.template})`
}
