/**
 * @canvakit/showreel — audio stage (STUB).
 *
 * Synthesizes narration (ElevenLabs TTS, one clip per timeline item that
 * declares `narration`) and generates ducked background music (ElevenLabs
 * Music API). Narration clips are placed by their item's *measured*
 * startMs — the adelay comes from the MeasuredTimeline, never a constant.
 */

import type {
  MeasuredTimeline,
  TimelineItem,
  Voice,
  Music,
} from "../core/index.js"

export interface NarrationClip {
  /** timeline item id this clip is anchored to */
  id: string
  /** absolute path to the synthesized narration audio */
  path: string
  /** placement on the master timeline (== item.startMs), in ms */
  startMs: number
  /** measured clip duration, in ms */
  durationMs: number
}

export interface AudioResult {
  narration: NarrationClip[]
  /** absolute path to the generated music bed */
  musicPath: string
}

/**
 * Produce narration clips anchored to the measured timeline plus a music
 * bed sized to the timeline's total length.
 */
export async function synthesizeAudio(
  _items: TimelineItem[],
  _measured: MeasuredTimeline,
  _voice: Voice,
  _music: Music
): Promise<AudioResult> {
  throw new Error("not implemented: @canvakit/showreel audio.synthesizeAudio")
}
