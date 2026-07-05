/**
 * @canvakit/showreel-agentic — the injectable agent port.
 *
 * `SceneAgent` is the seam: `renderScene` builds a brief and hands it to a
 * `SceneAgent`, which drives ONE agentproto session end-to-end (author →
 * screenshot → critique → iterate → encode) and returns once that session
 * has produced the clip at `brief.outPath`. Mirrors the `AudioDeps` /
 * `synthesizeAudioWith` injection idiom in `@canvakit/showreel`'s audio
 * stage: an interface + a resolver + a shipped default, so tests can swap in
 * a fake with no daemon, no LLM, no credits.
 */

import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { z } from "zod"

import type { SceneBrief } from "./brief.js"

/** The outcome of driving one scene-authoring agent session to completion. */
export interface SceneAgentResult {
  /** the agentproto session id that produced the clip */
  sessionId: string
}

/** Drives ONE agentproto session that produces a scene's clip. */
export interface SceneAgent {
  run(brief: SceneBrief): Promise<SceneAgentResult>
}

export interface ResolveSceneAgentOptions {
  /** An explicit agent to use (e.g. the fake in tests). Wins. */
  agent?: SceneAgent
  /** Base URL of the agentproto daemon HTTP API. Default http://127.0.0.1:18790. */
  daemonUrl?: string
  /** Adapter slug passed to the session spawn. Default "claude-code". */
  adapter?: string
  /**
   * Adapter mode id passed to the session spawn — e.g. the `claude-sdk`
   * gateway presets `"moonshot"` / `"openrouter"` (route a Kimi/GLM/DeepSeek
   * model through an Anthropic-compatible gateway), or `"native"`. Omitted
   * from the spawn when unset, so the daemon applies the adapter's own
   * default mode (unchanged behaviour for the `claude-code` default).
   */
  mode?: string
  /** Model id passed to the session spawn. Default "claude-sonnet-5". */
  model?: string
  /** Reasoning effort passed to the session spawn. Default "high". */
  effort?: string
  /** Poll interval while waiting for the session to finish, in ms. Default 2000. */
  pollIntervalMs?: number
  /** Hard cap on how long to wait for the session to finish, in ms. Default 10 minutes. */
  timeoutMs?: number
}

/** Pick the `SceneAgent` — injection > the shipped agentproto-daemon default. */
export function resolveSceneAgent(opts: ResolveSceneAgentOptions = {}): SceneAgent {
  return opts.agent ?? agentprotoSceneAgent(opts)
}

const DEFAULT_DAEMON_URL = "http://127.0.0.1:18790"
const DEFAULT_ADAPTER = "claude-code"
const DEFAULT_MODEL = "claude-sonnet-5"
const DEFAULT_POLL_INTERVAL_MS = 2000
// A real scene-authoring session runs Chrome + puppeteer scripts + several
// self-critique rounds end to end — 10 minutes proved too tight even for a
// simple 2-round cta-card scene (observed finishing ~40s past that mark).
const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000

/** Raised when the agentproto daemon can't be reached or reports a session error. */
export class SceneAgentDaemonError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SceneAgentDaemonError"
  }
}

const SessionStatusSchema = z.enum(["starting", "running", "exited", "killed", "error"])

/**
 * `SessionDescriptor` is a large union-of-optionals on the daemon side
 * (agent-cli/terminal/command/browser kinds); this only declares the fields
 * `agentprotoSceneAgent` actually reads. Zod strips the rest rather than
 * erroring, so the daemon is free to add fields without breaking this client.
 */
const SessionDescriptorSchema = z.object({
  id: z.string().min(1),
  status: SessionStatusSchema,
  busy: z.boolean(),
  turnsCompleted: z.number().int().nonnegative().optional(),
})

const RuntimeMetaSchema = z.object({ token: z.string().min(1) })

/**
 * The shipped default: drives the local agentproto daemon over plain HTTP —
 * `POST /sessions/agent` to spawn a claude-code session with the rendered
 * brief as its initial prompt, then `GET /sessions/:id` polled until
 * `turnsCompleted >= 1 && !busy`. Chosen over shelling out to the
 * `agentproto` CLI because the daemon's HTTP surface is the same transport
 * the MCP tools themselves call through (per `session-spawn.ts`'s
 * `spawnAgentSession`, shared by both) — a structured `SessionDescriptor` to
 * poll is a more stable contract than scraping subprocess stdout for "done".
 * `POST /sessions/agent` is a mutating route and requires the daemon's
 * per-boot Bearer token (read from `~/.agentproto/daemons/<port>.json`);
 * `GET /sessions/:id` is read-only and needs no auth.
 */
export function agentprotoSceneAgent(opts: ResolveSceneAgentOptions = {}): SceneAgent {
  const daemonUrl = opts.daemonUrl ?? DEFAULT_DAEMON_URL
  const adapter = opts.adapter ?? DEFAULT_ADAPTER
  const mode = opts.mode
  const model = opts.model ?? DEFAULT_MODEL
  // Effort is opt-in: only forwarded when the caller sets it. Some adapters
  // (e.g. claude-sdk) reject an `effort` option outright — sending a default
  // would fail every spawn — so absent an explicit value the adapter applies
  // its own per-model default.
  const effort = opts.effort
  const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    async run(brief: SceneBrief): Promise<SceneAgentResult> {
      const token = readDaemonToken(daemonUrl)
      const sessionId = await startSession(daemonUrl, token, brief, adapter, model, effort, mode)
      await waitForCompletion(daemonUrl, sessionId, pollIntervalMs, timeoutMs)
      return { sessionId }
    },
  }
}

/**
 * Read the daemon's per-boot Bearer token from `~/.agentproto/daemons/<port>.json`
 * (mirrored there regardless of workspace, keyed purely by port — the token
 * regenerates on every daemon restart, so this is read fresh each call).
 */
function readDaemonToken(daemonUrl: string): string {
  const port = new URL(daemonUrl).port
  const path = join(homedir(), ".agentproto", "daemons", `${port}.json`)

  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch (err) {
    throw new SceneAgentDaemonError(
      `agentprotoSceneAgent: could not read the daemon runtime token at ${path} — is the ` +
        `agentproto daemon running on port ${port}? (${err instanceof Error ? err.message : String(err)})`
    )
  }

  const result = RuntimeMetaSchema.safeParse(JSON.parse(raw))
  if (!result.success) {
    throw new SceneAgentDaemonError(`agentprotoSceneAgent: malformed runtime token file at ${path}`)
  }
  return result.data.token
}

async function startSession(
  daemonUrl: string,
  token: string,
  brief: SceneBrief,
  adapter: string,
  model: string,
  effort?: string,
  mode?: string
): Promise<string> {
  let response: Response
  try {
    response = await fetch(`${daemonUrl}/sessions/agent`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        adapter,
        ...(mode ? { mode } : {}),
        model,
        ...(effort ? { effort } : {}),
        cwd: brief.workdir,
        prompt: brief.prompt,
        label: `showreel-agentic:${brief.item.id}`,
      }),
    })
  } catch (err) {
    throw new SceneAgentDaemonError(
      `agentprotoSceneAgent: could not reach the agentproto daemon at ${daemonUrl} — ` +
        `${err instanceof Error ? err.message : String(err)}`
    )
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "")
    throw new SceneAgentDaemonError(
      `agentprotoSceneAgent: POST /sessions/agent failed (${String(response.status)}): ${body.slice(0, 500)}`
    )
  }
  const result = SessionDescriptorSchema.safeParse(await response.json())
  if (!result.success) {
    throw new SceneAgentDaemonError(
      `agentprotoSceneAgent: POST /sessions/agent returned an unexpected shape: ${result.error.message}`
    )
  }
  return result.data.id
}

function waitForCompletion(
  daemonUrl: string,
  sessionId: string,
  pollIntervalMs: number,
  timeoutMs: number
): Promise<void> {
  const deadline = Date.now() + timeoutMs

  const poll = async (): Promise<void> => {
    const descriptor = await fetchSession(daemonUrl, sessionId)
    if (descriptor.status === "error" || descriptor.status === "killed") {
      throw new SceneAgentDaemonError(
        `agentprotoSceneAgent: session ${sessionId} ended with status "${descriptor.status}"`
      )
    }
    const turnsCompleted = descriptor.turnsCompleted ?? 0
    if (turnsCompleted >= 1 && !descriptor.busy) return

    if (Date.now() >= deadline) {
      throw new SceneAgentDaemonError(
        `agentprotoSceneAgent: session ${sessionId} did not finish within ${String(timeoutMs)}ms`
      )
    }
    await sleep(pollIntervalMs)
    return poll()
  }

  return poll()
}

async function fetchSession(
  daemonUrl: string,
  sessionId: string
): Promise<z.infer<typeof SessionDescriptorSchema>> {
  let response: Response
  try {
    response = await fetch(`${daemonUrl}/sessions/${sessionId}`)
  } catch (err) {
    throw new SceneAgentDaemonError(
      `agentprotoSceneAgent: could not reach the agentproto daemon at ${daemonUrl} — ` +
        `${err instanceof Error ? err.message : String(err)}`
    )
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "")
    throw new SceneAgentDaemonError(
      `agentprotoSceneAgent: GET /sessions/${sessionId} failed (${String(response.status)}): ${body.slice(0, 500)}`
    )
  }
  const result = SessionDescriptorSchema.safeParse(await response.json())
  if (!result.success) {
    throw new SceneAgentDaemonError(
      `agentprotoSceneAgent: GET /sessions/${sessionId} returned an unexpected shape: ${result.error.message}`
    )
  }
  return result.data
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}
