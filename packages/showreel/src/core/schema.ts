/**
 * @canvakit/showreel — the frozen contract.
 *
 * This module owns two things that everything downstream depends on:
 *
 *   1. `ShowreelConfig` — the *declared input*, parsed from
 *      `showreel.config.json`. A single ordered `timeline` of
 *      heterogeneous `scene | capture` items; narration is anchored to an
 *      item by its `id` (never by a magic offset).
 *
 *   2. `MeasuredTimeline` — the *measured output* of the capture stage:
 *      `{ id, kind, startMs, endMs }[]`. This is THE contract between
 *      capture and assembly. Durations are real (a capture lasts as long
 *      as its `waitFor` resolved; a scene lasts its declared `duration`),
 *      never assumed. Narration `adelay` and clip placement derive from
 *      this — so A/V sync is deterministic and CI-diffable.
 *
 * The pipeline (browser/scenes/audio/assemble) is stubbed elsewhere; this
 * schema is intentionally solid because it's the piece we freeze today.
 */

import { z } from "zod"

/* ------------------------------------------------------------------ *
 * target — the live web app being driven
 * ------------------------------------------------------------------ */

export const ViewportSchema = z.object({
  width: z.number().int().positive().default(1920),
  height: z.number().int().positive().default(1080),
  /** device pixel ratio — 2 for retina-crisp capture */
  dpr: z.number().positive().default(2),
})
export type Viewport = z.infer<typeof ViewportSchema>

export const TargetSchema = z.object({
  /** base URL of the running app, e.g. http://localhost:5173 */
  url: z.string().url(),
  viewport: ViewportSchema.default({ width: 1920, height: 1080, dpr: 2 }),
  /**
   * Path to a Chrome/Chromium executable, or an `env:VAR` reference
   * resolved at runtime. puppeteer-core does not ship a browser.
   */
  chromePath: z.string().default("env:CHROME_PATH"),
  /**
   * A CSS selector that becomes true once the app is interactive.
   * Used as the hard fallback for every `waitFor` (readiness gate),
   * so captures never start against a half-mounted DOM.
   */
  readyFlag: z.string().default("body[data-ready=true]"),
})
export type Target = z.infer<typeof TargetSchema>

/* ------------------------------------------------------------------ *
 * brand — injected design tokens (consumed by @canvakit/designkit)
 * ------------------------------------------------------------------ */

export const BrandFontSchema = z.object({
  family: z.string().min(1),
  weights: z.array(z.number().int().positive()).optional(),
  href: z.string().optional(),
})
export type BrandFont = z.infer<typeof BrandFontSchema>

export const BrandSchema = z.object({
  /** a named designkit preset (e.g. "naia") */
  preset: z.string().optional(),
  /** token overrides merged over the preset (accent color, etc.) */
  tokens: z.record(z.string(), z.string()).default({}),
  /**
   * Explicit font faces the brand prescribes — shape aligned with
   * `@canvakit/designkit`'s `DesignArtifact.fonts`. When present, both the
   * agentic brief and the html-still renderer treat these as the fonts to
   * use (see `renderPrompt` in showreel-agentic and `renderSceneHtml`
   * below) instead of leaving font choice to the scene author.
   */
  fonts: z.array(BrandFontSchema).optional(),
})
export type Brand = z.infer<typeof BrandSchema>

/* ------------------------------------------------------------------ *
 * capture steps — the scripted interaction inside a `capture` item
 * ------------------------------------------------------------------ */

export const NavigateStepSchema = z.object({
  action: z.literal("navigate"),
  /** path appended to target.url (e.g. "/chat") */
  path: z.string(),
})

export const TypeStepSchema = z.object({
  action: z.literal("type"),
  selector: z.string(),
  text: z.string(),
  /** ms between keystrokes — humanizes the demo, defaults to instant */
  delay: z.number().int().nonnegative().default(0),
})

export const ClickStepSchema = z.object({
  action: z.literal("click"),
  selector: z.string(),
})

export const WaitForStepSchema = z.object({
  action: z.literal("waitFor"),
  /** selector to await; resolution timestamp becomes the item's endMs */
  selector: z.string(),
  /** hard cap in ms — on expiry the step fails loudly, never silently */
  timeout: z.number().int().positive().default(15000),
})

export const CaptureStepSchema = z.discriminatedUnion("action", [
  NavigateStepSchema,
  TypeStepSchema,
  ClickStepSchema,
  WaitForStepSchema,
])
export type CaptureStep = z.infer<typeof CaptureStepSchema>

/* ------------------------------------------------------------------ *
 * timeline items — heterogeneous, ordered (montage order == array order)
 * ------------------------------------------------------------------ */

/** Narration anchored to *this* item; placed at its measured startMs. */
const narrationField = z.string().optional()

export const SceneItemSchema = z.object({
  kind: z.literal("scene"),
  id: z.string().min(1),
  /**
   * A scene template ref, resolved via `SceneTemplateRegistry` /
   * `resolveSceneTemplate` (`../templates/registry.js`) into a canvakit-core
   * canva rendered by `renderCanva`. Accepts a scheme-prefixed ref
   * (`"builtin:hero-split"`, `"ws:_scenes/foo.md"`) or a bare name
   * (`"hero-split"`), which falls back to `builtin:<name>` — back-compat
   * with configs authored before the registry existed.
   */
  template: z.string().min(1),
  /** template data (title, subtitle, …) */
  data: z.record(z.string(), z.unknown()).default({}),
  /** declared duration in ms — a scene lasts exactly this long */
  duration: z.number().int().positive(),
  narration: narrationField,
})
export type SceneItem = z.infer<typeof SceneItemSchema>

export const RecordSchema = z.object({
  /** target capture framerate; assembly rescales to CFR */
  fps: z.number().int().positive().default(30),
  /** safety ceiling in ms — capture stops even if waitFor never resolves */
  maxDuration: z.number().int().positive().default(20000),
})
export type Record = z.infer<typeof RecordSchema>

export const ScreenshotSchema = z.object({
  /** capture a still the moment these selectors/step-ids resolve */
  at: z.array(z.string()).default([]),
})

export const CaptureItemSchema = z.object({
  kind: z.literal("capture"),
  id: z.string().min(1),
  record: RecordSchema.default({ fps: 30, maxDuration: 20000 }),
  /** scripted steps; the item's endMs is when the last waitFor resolves */
  steps: z.array(CaptureStepSchema).min(1),
  screenshot: ScreenshotSchema.optional(),
  narration: narrationField,
})
export type CaptureItem = z.infer<typeof CaptureItemSchema>

export const ClipItemSchema = z.object({
  kind: z.literal("clip"),
  id: z.string().min(1),
  /** source video, absolute or relative to the config file's directory */
  src: z.string().min(1),
  /** optional window within `src`; each bound defaults to the full measured span */
  trim: z
    .object({
      startMs: z.number().int().nonnegative().optional(),
      endMs: z.number().int().positive().optional(),
    })
    .optional(),
  fit: z.enum(["cover", "contain"]).default("cover"),
  narration: narrationField,
})
export type ClipItem = z.infer<typeof ClipItemSchema>

export const TimelineItemSchema = z.discriminatedUnion("kind", [
  SceneItemSchema,
  CaptureItemSchema,
  ClipItemSchema,
])
export type TimelineItem = z.infer<typeof TimelineItemSchema>

/* ------------------------------------------------------------------ *
 * voice / music / output
 * ------------------------------------------------------------------ */

export const VoiceSchema = z.object({
  provider: z.literal("elevenlabs").default("elevenlabs"),
  voiceId: z.string().min(1),
  model: z.string().default("eleven_multilingual_v2"),
})
export type Voice = z.infer<typeof VoiceSchema>

export const MusicSchema = z.object({
  /** ElevenLabs Music API prompt */
  prompt: z.string().min(1),
  /** ducking depth in dB while narration plays (negative = quieter) */
  duckDb: z.number().default(-14),
  /** fade in/out in ms */
  fade: z.number().int().nonnegative().default(2000),
})
export type Music = z.infer<typeof MusicSchema>

export const OutputSchema = z.object({
  dir: z.string().default("./out"),
  video: z.string().default("showreel.mp4"),
  deck: z.string().default("deck.pdf"),
  /** output resolution label, e.g. "1080p" */
  res: z.string().default("1080p"),
  /** seed for any stochastic step — reproducibility knob */
  seed: z.number().int().nonnegative().default(42),
})
export type Output = z.infer<typeof OutputSchema>

/* ------------------------------------------------------------------ *
 * top-level config
 * ------------------------------------------------------------------ */

export const ShowreelConfigSchema = z
  .object({
    $schema: z.string().optional(),
    target: TargetSchema,
    /**
     * Either an inline `Brand` object, or a design ref string (`"dk:heritage"`,
     * `"kit:naia"`, `"ws:_design/foo.md"`) resolved via
     * `@canvakit/designkit`'s `DesignSourceRegistry` — see `resolveBrand`
     * in `../brand/resolve.js`. `runShowreelWith` resolves this once,
     * up front, before any stage consumes it.
     */
    brand: z.union([BrandSchema, z.string().min(1)]).default({ tokens: {} }),
    timeline: z.array(TimelineItemSchema).min(1),
    voice: VoiceSchema,
    music: MusicSchema,
    output: OutputSchema.default({
      dir: "./out",
      video: "showreel.mp4",
      deck: "deck.pdf",
      res: "1080p",
      seed: 42,
    }),
  })
  .superRefine((cfg, ctx) => {
    // Timeline ids must be unique — narration + MeasuredTimeline key on id.
    const seen = new Set<string>()
    for (const [i, item] of cfg.timeline.entries()) {
      if (seen.has(item.id)) {
        ctx.addIssue({
          code: "custom",
          message: `duplicate timeline id "${item.id}" — ids must be unique (they key narration + the measured timeline)`,
          path: ["timeline", i, "id"],
        })
      }
      seen.add(item.id)
    }
  })
export type ShowreelConfig = z.infer<typeof ShowreelConfigSchema>

/* ------------------------------------------------------------------ *
 * MeasuredTimeline — THE contract between capture and assembly.
 * Produced by the capture/scenes stages with *real* timestamps; consumed
 * by audio (narration adelay) and assemble (concat, ducking, cuts).
 * ------------------------------------------------------------------ */

export interface MeasuredTimelineItem {
  /** matches the `id` of the source ShowreelConfig timeline item */
  id: string
  kind: "scene" | "capture" | "clip"
  /** measured start offset on the master timeline, in ms */
  startMs: number
  /** measured end offset on the master timeline, in ms */
  endMs: number
}

export type MeasuredTimeline = MeasuredTimelineItem[]

/* ------------------------------------------------------------------ *
 * validateConfig — parse + throw cleanly with a readable message.
 * ------------------------------------------------------------------ */

export class ShowreelConfigError extends Error {
  constructor(
    message: string,
    readonly issues: z.core.$ZodIssue[]
  ) {
    super(message)
    this.name = "ShowreelConfigError"
  }
}

/**
 * Parse an unknown value into a validated `ShowreelConfig`.
 * Throws `ShowreelConfigError` (with structured `issues`) on failure.
 */
export function validateConfig(input: unknown): ShowreelConfig {
  const result = ShowreelConfigSchema.safeParse(input)
  if (!result.success) {
    const lines = result.error.issues.map(issue => {
      const path = issue.path.length ? issue.path.join(".") : "(root)"
      return `  • ${path}: ${issue.message}`
    })
    throw new ShowreelConfigError(
      `invalid showreel config:\n${lines.join("\n")}`,
      result.error.issues
    )
  }
  return result.data
}
