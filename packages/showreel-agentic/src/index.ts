/**
 * @canvakit/showreel-agentic — public barrel.
 *
 * Installs a real agentproto agent (claude-code) as a pluggable
 * `VisualRenderer` for `@canvakit/showreel` — each scene is authored,
 * screenshotted, self-critiqued, and iterated by that agent instead of a
 * baked template.
 */

export { agenticVisualRenderer, SceneAgentNoClipError } from "./renderer.js"
export type { AgenticVisualRendererConfig, SceneKitResult } from "./renderer.js"

export { resolveSceneAgent, agentprotoSceneAgent, SceneAgentDaemonError } from "./agent.js"
export type { SceneAgent, SceneAgentResult, ResolveSceneAgentOptions } from "./agent.js"

export { buildBrief } from "./brief.js"
export type { SceneBrief, SceneNeighbors, BuildBriefOptions } from "./brief.js"

export { resolveSceneKitDir } from "./scene-kit.js"
