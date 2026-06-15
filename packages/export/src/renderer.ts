/**
 * resolveRenderer — the one place every surface picks the {@link ChromeRenderer}
 * for the pixel/PDF formats, so the choice is configuration, never a hard-coded
 * engine. Precedence:
 *
 *   1. an explicitly INJECTED renderer (opts.renderer) — a host that manages its
 *      own browser (puppeteer / playwright / a bundled chromium) wins outright.
 *   2. env CANVAKIT_RENDERER — selects a built-in engine. Only "local" ships in
 *      this package; any other value means "the host must inject that engine",
 *      and we say so loudly instead of guessing.
 *   3. the local system-Chrome renderer (honours CANVAKIT_CHROME for the binary)
 *      — the zero-dependency default that works on a dev box, a bureau, or a
 *      container that simply baked a `chrome-headless-shell` in and set the env.
 *
 * So there is no engine to "decide": a deployment configures via env (point
 * CANVAKIT_CHROME at a binary) or by injecting a renderer — without touching this
 * library.
 */

import { localChromeRenderer } from "./chrome.js"
import type { ChromeRenderer } from "./types.js"

export interface ResolveRendererOptions {
  /** An explicit renderer to use (a host-managed puppeteer/playwright/etc.). Wins. */
  renderer?: ChromeRenderer
  /** Binary path for the built-in local engine (else CANVAKIT_CHROME / discovery). */
  chrome?: string
}

/** Pick the renderer for `png`/`pdf` exports — injection > env > local Chrome. */
export function resolveRenderer(
  opts: ResolveRendererOptions = {}
): ChromeRenderer {
  if (opts.renderer) return opts.renderer
  const which = process.env.CANVAKIT_RENDERER?.trim().toLowerCase()
  if (which && which !== "local") {
    throw new Error(
      `CANVAKIT_RENDERER="${which}" selects an engine @canvakit/export does not ` +
        `bundle — pass { renderer } with a ${which} adapter, or unset it to use ` +
        `the local system-Chrome engine (set CANVAKIT_CHROME for the binary).`
    )
  }
  return localChromeRenderer(opts.chrome)
}
