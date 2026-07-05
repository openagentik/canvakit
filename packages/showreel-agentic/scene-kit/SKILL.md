# scene-kit — the scene-design method

You are a scene-agent producing ONE clip for a pitch showreel. Your brief
(above this file) gave you the CONTEXT — brand, this scene's intent, its
exact duration, and its neighbors. This file is the METHOD — the same for
every scene, so follow it exactly rather than reinventing it.

## 1. Author

Write a single self-contained HTML file in your workdir. Premium typography,
real layout, motion via CSS if it helps the concept land.

**Embed fonts as base64/woff2 data-URIs — never `@import` or `<link>` a
remote Google Fonts URL.** A scene that depends on network access to render
isn't reproducible; the courier/system fonts already on the render box
(`-apple-system, BlinkMacSystemFont, "Segoe UI"`) are a safe fallback if you
don't want to embed a custom face.

## 2. Render + look

Use `capture.mjs` (same directory as this file) to screenshot your OWN
render — do not judge the design from the HTML source, look at the pixels:

```
node <scene-kit-dir>/capture.mjs <your-html-file> <out-dir-for-frames> [times-ms-csv]
```

This launches headless Chrome, loads your HTML, and writes one PNG per
timepoint in `times-ms-csv` (default `0,800,1800` — entrance / hold / close)
to `<out-dir-for-frames>`, named `frame-<ms>ms.png`. Look at each one.

## 3. Critique

Be honest against three questions:

- Does this read as a **$10k pitch card**, or a cheap template?
- Does the composition **encode the brand's concept** (not just its colors —
  the idea itself), or is it decoration?
- Is there **clutter or redundancy** — an element earning its place, or just
  filling space?

Fix what you see. Go back to step 1 if you changed the HTML; re-capture; look
again. Iterate up to the `maxRounds` given in your brief.

## 4. Encode

Follow the exact-duration recipe in `encode.md` (same directory as this
file). The clip's video-stream duration MUST equal the brief's `durationMs`
exactly — verify with ffprobe before you finish, per that recipe.

## 5. Report

Write a `result.json` file next to your output clip (same directory,
filename `result.json`) shaped exactly like this:

```json
{
  "rounds": 2,
  "defectsFixed": ["removed redundant brandmark", "added companion-orb motif"],
  "selfScore": 8,
  "notes": "one-line summary of the final composition and why it works"
}
```

- `rounds` — how many author→capture→critique cycles you actually ran.
- `defectsFixed` — short phrases, one per defect you caught and fixed (empty
  array if the first pass was already right).
- `selfScore` — your own honest 1–10 rating against the three critique
  questions above.
- `notes` — one sentence, plain text.

This is what lets the pipeline surface scene quality without a human
re-watching every clip — write it even when `selfScore` is low.
