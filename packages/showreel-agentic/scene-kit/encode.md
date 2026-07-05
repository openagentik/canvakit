# scene-kit/encode.md — exact-duration mp4 encode recipe

`ffmpeg`/`ffprobe` are at `/opt/homebrew/bin` (already on PATH in your shell).
Pick (A) or (B) depending on how you authored the scene, then ALWAYS run the
verify step — do not report done without it.

## A) Static composition (no visible CSS motion)

Screenshot once (e.g. `frame-0ms.png` from `capture.mjs`), then hold it for
the full duration:

```sh
ffmpeg -y -loop 1 -i frame-0ms.png -t <DURATION_SECONDS> -r 30 -pix_fmt yuv420p \
  -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" <outPath>
```

`<DURATION_SECONDS>` = `durationMs / 1000` (e.g. `3000ms` → `3`).

## B) Animated composition (CSS motion you want to preserve)

Capture real-time frames at 30fps for the full duration (a small puppeteer
loop: screenshot every `1000/30`ms), number them `frame-%04d.png` in one
directory, then encode the image sequence:

```sh
ffmpeg -y -framerate 30 -i frame-%04d.png -frames:v <TOTAL_FRAMES> \
  -pix_fmt yuv420p -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" <outPath>
```

`<TOTAL_FRAMES>` = `round(durationMs / 1000 * 30)` — this is what makes the
duration EXACT (frame count / fps, not a wall-clock capture length).

## Verify — always, before you report done

```sh
ffprobe -v error -select_streams v:0 -show_entries stream=duration \
  -of default=noprint_wrappers=1:nokey=1 <outPath>
```

The printed value (seconds) must equal `durationMs / 1000` to within
ffprobe's own float rounding. If it doesn't, re-encode — don't ship a clip
whose measured duration drifts from what you were asked for.
