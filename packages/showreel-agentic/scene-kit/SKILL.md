---
name: scene-kit
description: >-
  The scene-design method for a showreel scene-agent producing one clip from a
  brief: read the starting canva, refine it, render and look, critique, encode,
  and report. The method is the same for every scene.
---

# scene-kit — the scene-design method

You are a scene-agent producing ONE clip for a pitch showreel. Your brief (above
this file) gave you the CONTEXT — brand, this scene's intent, its exact
duration, its neighbors, and (usually) a starting canva already rendered into
your workdir. This file is the METHOD — the same for every scene, so follow it
exactly rather than reinventing it.

## 0. Read the canva

If your brief points at a starting canva (`<workdir>/canva.html`), open it and
understand its slots before touching anything — it's a real, brand-tokened
render, not a mockup. It's a STARTING POINT, not a prison: refine it in step 1,
and only replace its layout outright if it genuinely can't carry this scene's
intent. If your brief has no starting canva (rare — resolution failed, or none
applies), author from a blank page as before.

## 1. Refine

Starting from the canva (or from a blank page if none was given), produce a
single self-contained HTML file in your workdir. Premium typography, real
layout, motion via CSS if it helps the concept land. Prefer targeted changes —
data, copy, a CSS override, a motion touch — over a full rewrite; a full rewrite
is a valid outcome, but only when the canva can't carry the idea, not by
default.

**If your brief's brand lists a `fonts` block ("EMBED THESE EXACTLY …"), those
ARE the fonts — embed exactly those families (and weights, if given) as base64
woff2 data-URIs. Do not pick your own faces, do not `@import`, do not substitute
a lookalike. Otherwise, apply the offline rule below.**

**HARD GATE — fonts must be offline-reproducible. Embed fonts as base64/woff2
data-URIs — never `@import` or `<link>` a remote Google Fonts URL, and never
reference `fonts.googleapis.com` / `fonts.gstatic.com` (or any other remote
host) from CSS `url(...)`.** A scene that depends on network access to render
isn't reproducible; the system fonts already on the render box
(`-apple-system, BlinkMacSystemFont, "Segoe UI"`) are a safe fallback if you
don't want to embed a custom face.

**Self-check before encoding (step 4): grep your HTML for `@import`,
`http://`/`https://` inside a `<link>` or `url(...)` font reference, and
`fonts.googleapis.com`/`fonts.gstatic.com`. If any match, embed that font as a
base64 woff2 data-URI (or drop it for the system-font fallback) and re-render
before moving on — do not encode a clip that still depends on a remote font.**
Only after this check passes may you set `fontsEmbedded: true` in your
`result.json` (step 5).

## 2. Render + look

Use `capture.mjs` (same directory as this file) to screenshot your OWN render —
do not judge the design from the HTML source, look at the pixels:

```
node <scene-kit-dir>/capture.mjs <your-html-file> <out-dir-for-frames> [times-ms-csv]
```

This launches headless Chrome, loads your HTML, and writes one PNG per timepoint
in `times-ms-csv` (default `0,800,1800` — entrance / hold / close) to
`<out-dir-for-frames>`, named `frame-<ms>ms.png`. Look at each one.

## 3. Critique

Be honest against three questions:

- Does this read as a **$10k pitch card**, or a cheap template?
- Does the composition **encode the brand's concept** (not just its colors — the
  idea itself), or is it decoration?
- Is there **clutter or redundancy** — an element earning its place, or just
  filling space?

Fix what you see. Go back to step 1 if you changed the HTML; re-capture; look
again. Iterate up to the `maxRounds` given in your brief.

## 4. Encode

Follow the exact-duration recipe in `encode.md` (same directory as this file).
The clip's video-stream duration MUST equal the brief's `durationMs` exactly —
verify with ffprobe before you finish, per that recipe.

## 5. Report

Write a `result.json` file next to your output clip (same directory, filename
`result.json`) shaped exactly like this:

```json
{
  "rounds": 2,
  "defectsFixed": ["removed redundant brandmark", "added companion-orb motif"],
  "selfScore": 8,
  "notes": "one-line summary of the final composition and why it works",
  "fontsEmbedded": true
}
```

- `rounds` — how many author→capture→critique cycles you actually ran.
- `defectsFixed` — short phrases, one per defect you caught and fixed (empty
  array if the first pass was already right).
- `selfScore` — your own honest 1–10 rating against the three critique questions
  above.
- `notes` — one sentence, plain text.
- `fontsEmbedded` — result of the step-1 HARD GATE self-check: `true` only if
  your HTML has zero remote font references (grep came back clean, or you
  embedded/removed everything it found). Report `false` honestly rather than
  skip the field — the renderer only warns, it doesn't fail the render.

This is what lets the pipeline surface scene quality without a human re-watching
every clip — write it even when `selfScore` is low.
