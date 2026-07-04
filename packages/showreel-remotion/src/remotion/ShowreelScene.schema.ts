import { z } from "zod"

/**
 * `ShowreelScene` composition props — a minimal title/subtitle card, kept
 * intentionally tiny (this bridge is a POC, not a design system).
 * `durationMs` is the scene's declared duration; it never varies across
 * frames but drives `calculateShowreelSceneDuration`'s frame-exact
 * `durationInFrames` (fps * durationMs / 1000), the whole point of routing
 * a scene through Remotion instead of a static-still + ffmpeg encode.
 */
export const showreelSceneSchema = z.object({
  title: z.string(),
  subtitle: z.string().default(""),
  accent: z.string().default("#5B8CFF"),
  durationMs: z.number().int().positive(),
})
export type ShowreelSceneProps = z.infer<typeof showreelSceneSchema>

export const SHOWREEL_SCENE_FPS = 30

/** Frame-exact duration for `durationMs` at `SHOWREEL_SCENE_FPS`. */
export function calculateShowreelSceneDuration(props: ShowreelSceneProps): number {
  return Math.round((SHOWREEL_SCENE_FPS * props.durationMs) / 1000)
}
