/**
 * `remotionVisualRenderer` — install Remotion as canvakit's scene renderer.
 *
 * `renderScene` maps a `SceneItem` (template data + brand tokens) to the
 * `ShowreelScene` composition's props and renders it via
 * `@agstudio/render-core`'s `createRenderer().renderVideo(...)`, with
 * `calculateShowreelSceneDuration` giving it a frame-exact
 * `durationInFrames` (fps * duration / 1000) — the thing the HTML/still +
 * ffmpeg default's screencast ancestor could never guarantee.
 *
 * Pass the result as `resolveVisualRenderer({ renderer: remotionVisualRenderer() })`
 * (or straight into `renderScenesWith`) to swap it in for a live pipeline.
 */
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createRenderer } from "@agstudio/render-core"
import type { RendererConfig } from "@agstudio/render-core"
import type { Brand, RenderedClip, SceneItem, VisualRenderer } from "@canvakit/showreel"

import { resolveShowreelRemotionEntry } from "./resolve-entry.js"
import type { ShowreelSceneProps } from "./remotion/ShowreelScene.schema.js"

const DEFAULT_ACCENT = "#5B8CFF"

export interface RemotionVisualRendererConfig {
  /** Override render-core's Renderer config (bundle cache TTL, custom entry, ...). */
  renderer?: RendererConfig
  /** Where to write rendered clips; defaults to a fresh tmp dir. */
  outDir?: string
}

/** A `VisualRenderer` backed by `@agstudio/render-core`'s Remotion runtime. */
export function remotionVisualRenderer(
  config: RemotionVisualRendererConfig = {}
): VisualRenderer {
  const renderer = createRenderer({
    entryPoint: resolveShowreelRemotionEntry(),
    ...config.renderer,
  })

  return {
    async renderScene(item: SceneItem, brand: Brand): Promise<RenderedClip> {
      const outDir = config.outDir ?? mkdtempSync(join(tmpdir(), "showreel-remotion-"))
      const outputPath = join(outDir, `${item.id}.mp4`)

      await renderer.renderVideo({
        compositionId: "ShowreelScene",
        props: sceneProps(item, brand),
        outputPath,
      })

      return { clipPath: outputPath, durationMs: item.duration }
    },
  }
}

/** Map a scene's `template` data + brand tokens to `ShowreelScene` props. */
function sceneProps(item: SceneItem, brand: Brand): ShowreelSceneProps {
  const title = item.data.title
  const subtitle = item.data.subtitle
  return {
    title: typeof title === "string" ? title : "",
    subtitle: typeof subtitle === "string" ? subtitle : "",
    accent: brand.tokens.accent ?? DEFAULT_ACCENT,
    durationMs: item.duration,
  }
}
