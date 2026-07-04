# @canvakit/showreel

Generate a pitch **showreel** from a live web app — a single
`showreel.config.json` in, a narrated `.mp4` + `deck.pdf` out.

> **Status: scaffold.** The zod schema and the `MeasuredTimeline` (ms)
> contract are frozen and tested. The pipeline stages
> (`browser` / `scenes` / `audio` / `assemble`) are typed stubs whose
> bodies `throw new Error("not implemented")` — the real
> puppeteer-core / ElevenLabs / ffmpeg wiring branches in next.

## The pipeline (target shape)

1. **browser** — drive the live app (puppeteer-core, headless Chrome):
   scripted `navigate` / `type` / `click` / `waitFor` → screenshots of key
   states + a screen-recording.
2. **scenes** — HTML/CSS promo motion-graphics (brand tokens injected via
   `@canvakit/designkit`), recorded through the same headless-Chrome path.
3. **audio** — ElevenLabs TTS narration, one clip per timeline item,
   placed by its *measured* `startMs`; ElevenLabs Music API bed, ducked.
4. **assemble** — ffmpeg mux (CFR concat, fades, title/outro cards) + a
   deck PDF via `@canvakit/export` (Chrome print-to-pdf).

## The frozen contract: `MeasuredTimeline`

```ts
interface MeasuredTimelineItem {
  id: string              // matches the config timeline item's id
  kind: "scene" | "capture"
  startMs: number         // measured offset on the master timeline
  endMs: number
}
type MeasuredTimeline = MeasuredTimelineItem[]
```

This is **the** interface between capture and assembly. Durations are
*measured*, never assumed — a capture lasts until its `waitFor` resolves;
a scene lasts its declared `duration`. Narration `adelay` and clip
placement derive from this array, so A/V sync is deterministic and the
timeline is CI-diffable. It stays purely temporal: no clip paths live
here (those belong to `CaptureResult` / `SceneResult` / `AudioResult`).

## Config

See [`showreel.config.example.jsonc`](./showreel.config.example.jsonc).
`timeline` is a single ordered list of heterogeneous `scene | capture`
items (montage order == array order); item `id`s must be unique because
they key both narration and the measured timeline.

## Usage

```sh
# validate + preview the planned timeline (no rendering yet)
canvakit showreel packages/showreel/showreel.config.example.jsonc
```

```ts
import { validateConfig, type ShowreelConfig } from "@canvakit/showreel"

const config: ShowreelConfig = validateConfig(JSON.parse(raw))
```

## Structure

```
src/
  core/       schema.ts — zod contract + MeasuredTimeline + validateConfig
  browser/    puppeteer-core capture (stub)
  scenes/     designkit promo scenes (stub)
  audio/      ElevenLabs TTS + music (stub)
  assemble/   ffmpeg mux + deck PDF (stub)
  index.ts    barrel
```
