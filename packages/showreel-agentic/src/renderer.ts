/**
 * @canvakit/showreel-agentic — `agenticVisualRenderer`.
 *
 * Installs the agentic pipeline as a `VisualRenderer` for `@canvakit/showreel`
 * (see `../showreel/src/renderer/index.ts`): `renderScene` builds a brief,
 * hands it to a `SceneAgent` (the real agentproto-daemon driver by default,
 * or an injected fake in tests), and asserts the agent actually produced the
 * clip it promised at `brief.outPath`. No puppeteer/ffmpeg dependency here —
 * the agent does its own Chrome + ffmpeg inside its own session/workdir.
 */

import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { z } from "zod"

import type { Brand, RenderedClip, SceneItem, VisualRenderer } from "@canvakit/showreel"

import { buildBrief } from "./brief.js"
import type { SceneNeighbors } from "./brief.js"
import { resolveSceneAgent } from "./agent.js"
import type { ResolveSceneAgentOptions } from "./agent.js"

/** scene-kit's `result.json` self-report shape — see `scene-kit/SKILL.md` step 5. */
const SceneResultSchema = z.object({
  rounds: z.number().int().nonnegative(),
  defectsFixed: z.array(z.string()),
  selfScore: z.number().min(1).max(10),
  notes: z.string(),
  /** step-1 HARD GATE self-check result — absent from older agents, non-fatal either way. */
  fontsEmbedded: z.boolean().optional(),
})
export type SceneKitResult = z.infer<typeof SceneResultSchema>

export interface AgenticVisualRendererConfig extends ResolveSceneAgentOptions {
  /** Self-critique iteration cap handed to each scene's brief. Default 3. */
  maxRounds?: number
  /** Base dir for per-scene workdirs/outputs; defaults to a fresh tmp dir per scene. */
  baseDir?: string
  /** Timeline context resolver — given a scene, returns its prev/next siblings. */
  neighborsOf?(item: SceneItem): SceneNeighbors | undefined
}

/** Raised when a `SceneAgent` reports done but never wrote the clip it promised. */
export class SceneAgentNoClipError extends Error {
  constructor(outPath: string, sessionId: string) {
    super(
      `agenticVisualRenderer: session ${sessionId} finished but produced no clip at ${outPath}`
    )
    this.name = "SceneAgentNoClipError"
  }
}

/** A `VisualRenderer` where each scene is produced by a real agentproto agent. */
export function agenticVisualRenderer(config: AgenticVisualRendererConfig = {}): VisualRenderer {
  const sceneAgent = resolveSceneAgent(config)
  const maxRounds = config.maxRounds ?? 3

  return {
    async renderScene(item: SceneItem, brand: Brand): Promise<RenderedClip> {
      const sceneDir = mkdtempSync(join(config.baseDir ?? tmpdir(), `showreel-agentic-${item.id}-`))
      const outPath = join(sceneDir, `${item.id}.mp4`)

      const brief = await buildBrief(item, brand, {
        outPath,
        workdir: sceneDir,
        neighbors: config.neighborsOf?.(item),
        maxRounds,
      })

      const { sessionId } = await sceneAgent.run(brief)

      if (!existsSync(outPath) || statSync(outPath).size === 0) {
        throw new SceneAgentNoClipError(outPath, sessionId)
      }

      // Assembly already fits clips to the measured slot, so the declared
      // duration is what's returned regardless — this is a drift warning
      // for the agent's own ffprobe self-check, not a hard requirement.
      const measuredMs = await ffprobeDurationMsSafe(outPath)
      if (measuredMs !== null && Math.abs(measuredMs - item.duration) > 50) {
        console.warn(
          `agenticVisualRenderer: scene "${item.id}" clip duration drifted — ` +
            `declared ${String(item.duration)}ms, measured ${String(measuredMs)}ms.`
        )
      }

      logSceneKitResult(item.id, brief.resultPath)

      return { clipPath: outPath, durationMs: item.duration }
    },
  }
}

/**
 * Surface the scene-agent's `result.json` self-report (scene-kit step 5), if
 * it wrote one — non-fatal either way: an old/misbehaving agent that skips
 * or malforms it doesn't fail the render, it just forfeits this visibility.
 */
function logSceneKitResult(sceneId: string, resultPath: string): void {
  if (!existsSync(resultPath)) return

  let raw: string
  try {
    raw = readFileSync(resultPath, "utf8")
  } catch (err) {
    console.warn(
      `agenticVisualRenderer: scene "${sceneId}" result.json could not be read — ` +
        `${err instanceof Error ? err.message : String(err)}`
    )
    return
  }

  let result: ReturnType<typeof SceneResultSchema.safeParse>
  try {
    result = SceneResultSchema.safeParse(JSON.parse(raw))
  } catch (err) {
    console.warn(
      `agenticVisualRenderer: scene "${sceneId}" result.json is not valid JSON — ` +
        `${err instanceof Error ? err.message : String(err)}`
    )
    return
  }

  if (!result.success) {
    console.warn(
      `agenticVisualRenderer: scene "${sceneId}" result.json has an unexpected shape: ${result.error.message}`
    )
    return
  }

  console.log(
    `agenticVisualRenderer: scene "${sceneId}" self-report — rounds=${String(result.data.rounds)} ` +
      `selfScore=${String(result.data.selfScore)}/10 — ${result.data.notes}`
  )

  if (result.data.fontsEmbedded === false) {
    console.warn(
      `agenticVisualRenderer: scene "${sceneId}" shipped remote fonts — not offline-reproducible.`
    )
  }
}

/** Light ffprobe spawn — returns null (never throws) if it can't measure. */
function ffprobeDurationMsSafe(path: string): Promise<number | null> {
  return new Promise(resolvePromise => {
    const ff = spawn(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        path,
      ],
      { stdio: ["ignore", "pipe", "ignore"] }
    )
    let stdout = ""
    ff.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    ff.on("error", () => resolvePromise(null))
    ff.on("close", code => {
      if (code !== 0) {
        resolvePromise(null)
        return
      }
      const seconds = Number.parseFloat(stdout.trim())
      resolvePromise(Number.isFinite(seconds) ? Math.round(seconds * 1000) : null)
    })
  })
}
