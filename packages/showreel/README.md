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
  kind: "scene" | "capture" | "clip"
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
`timeline` is a single ordered list of heterogeneous `scene | capture |
clip` items (montage order == array order); item `id`s must be unique
because they key both narration and the measured timeline.

### The `clip` kind

Mounts an existing video file onto the timeline:

```json
{
  "kind": "clip",
  "id": "roll",
  "src": "footage/roll.mp4",
  "trim": { "startMs": 1000, "endMs": 4000 },
  "fit": "cover",
  "narration": "And here's the real thing, in production."
}
```

- `src` resolves relative to the **config file's own directory** (absolute
  paths pass through unchanged) — a clip asset travels with its config,
  unlike a `brand` ref (see below), which resolves relative to wherever the
  process is run from.
- No `duration` field — a clip's length is MEASURED via `ffprobe`, never
  declared. `trim` (both bounds optional) narrows that measured window; a
  `trim` outside what was actually measured throws immediately, naming the
  item id and the resolved path.
- `fit` is `"cover"` (default — crops to fill, no bars) or `"contain"`
  (letterboxes, never crops).
- Like a `scene`, a `clip` is always a segmentation singleton — it breaks a
  run of consecutive `capture` items into two separate segments.

### `brand` — using an existing design-kit `.design.md`

`brand` accepts an inline object, or a design ref string resolved via
`@canvakit/designkit`'s `DesignSourceRegistry` (`dk:<preset>`, `kit:<slug>`
→ `_design/<slug>.md`, or `ws:<path>` → any workspace file). The `ws:`
resolver takes a plain filesystem path, so it already reaches ANY
`.design.md` on disk that a relative path can walk to — no new scheme is
needed to point a showreel at a design kit that lives outside the
package's own `_design/` folder. For example, the Agentik brand kit at
`projects/agentik-branding/design-kit/agentik.design.md` (repo-relative)
is usable as-is:

```jsonc
// invoked from this package's root: canvakit showreel <config>
"brand": "ws:../../agentik-branding/design-kit/agentik.design.md"
```

(`agentik-dark.design.md` sits right next to it for a dark-surface variant.)
`ws:`/`kit:` refs resolve relative to **`process.cwd()`** when the pipeline
runs (`runShowreelWith`'s default `fs`, or `deps.fs` if you override it) —
not the config file's directory, unlike a `clip`'s `src` above — so the
exact `../` count depends on where you invoke `canvakit showreel` from; the
path above assumes the canonical invocation shown in Usage, from
`packages/showreel/`.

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

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0 future
license: free for any use except offering a competing product or service, and
each version becomes Apache-2.0 two years after its release. Copyright AGENTIK SAS.
