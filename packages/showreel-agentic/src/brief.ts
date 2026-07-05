/**
 * @canvakit/showreel-agentic — the brief.
 *
 * `buildBrief` turns a `SceneItem` + `Brand` + timeline neighbors into the
 * `SceneBrief` a `SceneAgent` drives. The rendered prompt splits CONTEXT
 * (per-scene: brand, intent, duration, neighbors, paths — data that changes
 * every call) from METHOD (durable: refine→capture→critique→iterate→
 * encode→report, identical for every scene) — the method lives once in
 * `scene-kit/SKILL.md`, and this prompt only points at it.
 *
 * The one piece of I/O `buildBrief` performs: it resolves `item.template`
 * to a canva via `resolveSceneTemplate` + `renderCanva` (both from
 * `@canvakit/showreel` — the same registry/bridge the html-still renderer
 * consumes, see Axis 2) and writes the rendered starting HTML into the
 * scene's `workdir` — so the agent refines a real canva instead of
 * authoring from a blank page. Resolution never throws (the registry's own
 * contract): an unresolvable ref degrades to no starting canva, and the
 * prompt says so plainly.
 */

import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

import { createLocalFs, renderCanva, resolveSceneTemplate } from "@canvakit/showreel"
import type { Brand, SceneItem, SceneTemplate } from "@canvakit/showreel"

import { resolveSceneKitDir } from "./scene-kit.js"

/** Timeline context either side of the scene being authored. */
export interface SceneNeighbors {
  prev?: SceneItem
  next?: SceneItem
}

/** The starting canva resolved for this scene, written into the workdir. */
export interface SceneCanva {
  /** absolute path the starting canva HTML was written to */
  path: string
  /** the resolved ref, e.g. "builtin:hero-split" */
  templateId: string
  /** data fields the canva expects — title, subtitle, stat, … */
  slots: string[]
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
  /** the starting canva resolved for `item.template`, when one resolved */
  canva?: SceneCanva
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
const CANVA_FILENAME = "canva.html"

/** Build the `SceneBrief` (context + prompt) for one scene, writing the
 *  resolved starting canva into `opts.workdir`. */
export async function buildBrief(
  item: SceneItem,
  brand: Brand,
  opts: BuildBriefOptions
): Promise<SceneBrief> {
  const maxRounds = opts.maxRounds ?? DEFAULT_MAX_ROUNDS
  const durationMs = item.duration
  const resultPath = join(dirname(opts.outPath), RESULT_FILENAME)
  const canva = await resolveStartingCanva(item, brand, opts.workdir)

  const brief: SceneBrief = {
    outPath: opts.outPath,
    workdir: opts.workdir,
    resultPath,
    durationMs,
    item,
    brand,
    neighbors: opts.neighbors,
    maxRounds,
    canva: canva ?? undefined,
    prompt: "",
  }
  brief.prompt = renderPrompt(brief)
  return brief
}

/**
 * Resolve `item.template` to a `SceneTemplate`, render it under `brand`,
 * and write it into `workdir/canva.html`. Never throws — an unresolvable
 * ref (the registry already warned why) or a write failure both degrade to
 * `null`, so a scene without a usable canva still gets a brief.
 */
async function resolveStartingCanva(
  item: SceneItem,
  brand: Brand,
  workdir: string
): Promise<SceneCanva | null> {
  let template: SceneTemplate | null
  try {
    template = await resolveSceneTemplate(item.template, { fs: createLocalFs(process.cwd()) })
  } catch (err) {
    console.warn(
      `[canvakit-showreel-agentic] scene "${item.id}": resolving template "${item.template}" threw — ${
        err instanceof Error ? err.message : String(err)
      }`
    )
    return null
  }
  if (!template) return null

  const path = join(workdir, CANVA_FILENAME)
  try {
    const html = await renderCanva(template, item.data, brand)
    await mkdir(workdir, { recursive: true })
    await writeFile(path, html, "utf8")
  } catch (err) {
    console.warn(
      `[canvakit-showreel-agentic] scene "${item.id}": rendering/writing the starting canva failed — ${
        err instanceof Error ? err.message : String(err)
      }`
    )
    return null
  }
  return { path, templateId: template.id, slots: template.slots }
}

function renderPrompt(brief: SceneBrief): string {
  const { item, brand, neighbors, durationMs, maxRounds, outPath, resultPath, canva } = brief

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
  const canvaBlock = renderCanvaBlock(canva, item.template)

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
${canvaBlock}
Method: follow ${join(kitDir, "SKILL.md")} exactly — it covers refining the
canva above, using ${join(kitDir, "capture.mjs")} to screenshot + critique
your own render, iterating, and the exact-duration encode recipe in
${join(kitDir, "encode.md")}.

Write the final clip to EXACTLY this path: ${outPath}
Write your scene-kit self-report (including \`fontsEmbedded\`) to EXACTLY this path: ${resultPath}
maxRounds: ${maxRounds}`
}

/**
 * Describe the starting canva the agent must refine — its path, the ref it
 * resolved from, and its slots (the data fields it already renders). Falls
 * back to a plain notice when no canva resolved (unknown ref, write
 * failure) so the agent still gets a coherent brief instead of a dangling
 * reference to a file that doesn't exist.
 */
function renderCanvaBlock(canva: SceneCanva | undefined, templateRef: string): string {
  if (!canva) {
    return `\nNo starting canva resolved for template ref "${templateRef}" — author the scene yourself, following the brand above.\n`
  }
  return `
Starting canva: ${canva.path} (resolved from "${canva.templateId}").
It already renders this scene's slots: ${canva.slots.join(", ") || "(none declared)"}.
REFINE it — render it, screenshot it, critique it against the brand concept,
then patch it (data + targeted CSS/motion overrides). Only invent a new
layout if the canva genuinely can't carry this scene's intent; don't discard
a working canva for the sake of novelty.
`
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
