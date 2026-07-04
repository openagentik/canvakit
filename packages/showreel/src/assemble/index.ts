/**
 * @canvakit/showreel — assemble stage (STUB).
 *
 * The ffmpeg layer + PDF deck. Consumes the MeasuredTimeline plus the
 * clips/screenshots/audio from the earlier stages and produces the final
 * artifacts:
 *
 *   - concat all clips to a single CFR video (rescale to -r fps, -vsync
 *     cfr) so mux is trivial and audio never drifts
 *   - place narration via adelay=startMs derived from the measured
 *     timeline, then amix; duck music under narration
 *   - title/outro cards + crossfades
 *   - deck PDF via @canvakit/export (headless-Chrome print-to-pdf)
 */

import type {
  MeasuredTimeline,
  Music,
  Output,
} from "../core/index.js"
import type { CaptureResult } from "../browser/index.js"
import type { SceneResult } from "../scenes/index.js"
import type { AudioResult } from "../audio/index.js"

export interface AssembleInput {
  measured: MeasuredTimeline
  captures: CaptureResult[]
  scenes: SceneResult[]
  audio: AudioResult
  music: Music
  output: Output
}

export interface ShowreelArtifacts {
  /** absolute path to the final muxed video */
  videoPath: string
  /** absolute path to the exported deck PDF */
  deckPath: string
}

/**
 * Mux everything into the final video (CFR concat + ducked audio + cards)
 * and export the deck PDF.
 */
export async function assemble(
  _input: AssembleInput
): Promise<ShowreelArtifacts> {
  throw new Error("not implemented: @canvakit/showreel assemble.assemble")
}
