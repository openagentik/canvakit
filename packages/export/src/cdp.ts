/**
 * cdpChromeRenderer — a {@link ChromeRenderer} backed by Chrome DevTools
 * Protocol `Page.printToPDF`, the only path that produces **branded running
 * header/footer + page numbers**. The CLI `--print-to-pdf` (see chrome.ts)
 * can't: Chrome doesn't implement `@page` margin boxes, and the CLI exposes no
 * header/footer template. CDP does, via `displayHeaderFooter` +
 * `headerTemplate`/`footerTemplate` (special `pageNumber`/`totalPages`/`title`
 * spans Chrome fills in).
 *
 * Ported from the proven deep-research `bible` pipeline (render-pdf.mjs):
 *   - `preferCSSPageSize: true` so the injected `@page { size; margin }` (and
 *     `@page :first { margin: 0 }` for the cover) drives geometry, and the
 *     header/footer render INSIDE the page margin — so a full-bleed cover (0
 *     margin) automatically gets no header/footer.
 *   - header/footer templates use a SYSTEM font: Chrome renders them in an
 *     isolated context with NO access to the document's @font-face/web fonts.
 *
 * Engine notes: spawns a headless Chrome per render (no shared state), talks CDP
 * over the global `WebSocket` (Node 20.10+/22). Zero npm deps — shells out to a
 * browser already on the machine, like chrome.ts. Opt-in: the default renderer
 * stays the CLI one; select this via `CANVAKIT_RENDERER=cdp` or inject it.
 */

import { spawn } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { findChrome } from "./chrome.js"
import type { ChromeRenderer, PageOptions } from "./types.js"

/**
 * Running-header / footer content. A bare string drops into one slot (header →
 * left, footer → left, preserving the historical full-width-left look); the
 * object form places content in any of the three print slots independently.
 */
export type HeaderFooter =
  | string
  | { left?: string; center?: string; right?: string }

/** Which slot the auto page numbers ("n / total") land in. Default `right`. */
export type Slot = "left" | "center" | "right"

export interface CdpRendererOptions {
  /** Chrome binary (else discovered — CANVAKIT_CHROME / system Chrome). */
  chrome?: string
  /** Running-header content (rendered in the top page margin). */
  header?: HeaderFooter
  /** Running-footer content (rendered in the bottom page margin). */
  footer?: HeaderFooter
  /** Append "current / total" page numbers to the footer. */
  pageNumbers?: boolean
  /** Slot the page numbers occupy (composing with any footer content there). Default `right`. */
  pageNumbersSlot?: Slot
  /** ms to wait after navigation for fonts/images to settle. Default 2500. */
  waitMs?: number
}

const sleep = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/** System sans stack — Chrome header/footer templates can't see web fonts. */
const SYS_FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"

/** Wrap header/footer inner HTML with the sizing Chrome's template context needs
 *  (it defaults to ~0 font-size and has no page styles). */
function chromeBox(inner: string): string {
  return (
    `<div style="font-size:9px;font-family:${SYS_FONT};color:#8b90b8;` +
    `width:100%;padding:0 16mm;-webkit-print-color-adjust:exact;">${inner}</div>`
  )
}

const PAGE_NO =
  `<span style="font-variant-numeric:tabular-nums;">` +
  `<span class="pageNumber"></span> / <span class="totalPages"></span></span>`

/**
 * Compile a header/footer into Chrome's template HTML as a three-slot flex row
 * (left · center · right). A string lands in `stringSlot`; page numbers compose
 * into `pageNumbersSlot` (appended after any content already there). Returns the
 * empty `<div></div>` Chrome wants when there is nothing to show.
 */
export function slotsTemplate(
  hf: HeaderFooter | undefined,
  pageNumbers: boolean,
  pageNumbersSlot: Slot,
  stringSlot: Slot
): string {
  const slots: { left?: string; center?: string; right?: string } = !hf
    ? {}
    : typeof hf === "string"
      ? { [stringSlot]: hf }
      : { ...hf }
  if (pageNumbers) {
    const prev = slots[pageNumbersSlot]
    slots[pageNumbersSlot] = prev ? `${prev} ${PAGE_NO}` : PAGE_NO
  }
  if (!slots.left && !slots.center && !slots.right) return "<div></div>"
  const cell = (c: string | undefined, align: Slot): string =>
    `<span style="flex:1;text-align:${align};">${c ?? ""}</span>`
  return chromeBox(
    `<div style="display:flex;width:100%;align-items:center;">` +
      `${cell(slots.left, "left")}${cell(slots.center, "center")}${cell(slots.right, "right")}</div>`
  )
}

/** A WebSocket-ish minimal surface (global WebSocket / a ws shim). */
interface MinimalWebSocket {
  send(data: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((ev: { data: string }) => void) | null
}

function getWebSocketCtor(): new (url: string) => MinimalWebSocket {
  const ctor = (globalThis as { WebSocket?: unknown }).WebSocket
  if (typeof ctor !== "function") {
    throw new Error(
      "cdpChromeRenderer needs a global WebSocket (Node 20.10+/22). Upgrade Node, " +
        "or use the default CLI renderer (no header/footer/page numbers), or inject a renderer."
    )
  }
  return ctor as new (url: string) => MinimalWebSocket
}

/** Drive one headless-Chrome CDP session over a temp HTML file → result bytes. */
async function withCdp<T>(
  chrome: string,
  html: string,
  waitMs: number,
  run: (
    send: (
      method: string,
      params?: Record<string, unknown>
    ) => Promise<Record<string, unknown>>
  ) => Promise<T>
): Promise<T> {
  const port = 9200 + Math.floor(Math.random() * 700)
  const dir = mkdtempSync(join(tmpdir(), "canvakit-cdp-"))
  const htmlPath = join(dir, "input.html")
  writeFileSync(htmlPath, html, "utf8")

  const proc = spawn(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--no-sandbox",
      `--remote-debugging-port=${port}`,
      "about:blank",
    ],
    { stdio: "ignore" }
  )

  const cleanup = (): void => {
    try {
      proc.kill()
    } catch {
      /* already gone */
    }
    rmSync(dir, { recursive: true, force: true })
  }

  try {
    // Discover the page target's WebSocket URL.
    let wsUrl: string | undefined
    for (let i = 0; i < 40 && !wsUrl; i++) {
      await sleep(250)
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json`)
        const targets = (await res.json()) as Array<{
          type: string
          webSocketDebuggerUrl?: string
        }>
        wsUrl = targets.find(t => t.type === "page")?.webSocketDebuggerUrl
      } catch {
        /* not up yet */
      }
    }
    if (!wsUrl) throw new Error("CDP endpoint not reachable")

    const WebSocketCtor = getWebSocketCtor()
    const ws = new WebSocketCtor(wsUrl)
    let nextId = 1
    const pending = new Map<number, (result: Record<string, unknown>) => void>()
    const send = (
      method: string,
      params: Record<string, unknown> = {}
    ): Promise<Record<string, unknown>> =>
      new Promise(resolve => {
        const id = nextId++
        pending.set(id, resolve)
        ws.send(JSON.stringify({ id, method, params }))
      })

    await new Promise<void>(resolve => {
      ws.onopen = resolve
    })
    ws.onmessage = (ev): void => {
      const msg = JSON.parse(ev.data) as {
        id?: number
        result?: Record<string, unknown>
      }
      if (msg.id != null && pending.has(msg.id)) {
        pending.get(msg.id)!(msg.result ?? {})
        pending.delete(msg.id)
      }
    }

    await send("Page.enable")
    await send("Page.navigate", { url: `file://${htmlPath}` })
    await sleep(waitMs)
    const result = await run(send)
    ws.close()
    return result
  } finally {
    cleanup()
  }
}

/** A CDP-backed renderer with branded header/footer + page numbers. */
export function cdpChromeRenderer(
  opts: CdpRendererOptions = {}
): ChromeRenderer {
  const bin = (): string => opts.chrome ?? findChrome()
  const wait = opts.waitMs ?? 2500
  const display = Boolean(opts.header || opts.footer || opts.pageNumbers)

  return {
    async toPdf(html: string, page: PageOptions = {}): Promise<Buffer> {
      const data = await withCdp(
        bin(),
        html,
        page.waitMs ?? wait,
        async send => {
          const pnSlot = opts.pageNumbersSlot ?? "right"
          const res = await send("Page.printToPDF", {
            printBackground: page.background ?? true,
            preferCSSPageSize: true,
            landscape: page.landscape ?? false,
            displayHeaderFooter: display,
            headerTemplate: slotsTemplate(opts.header, false, pnSlot, "left"),
            footerTemplate: slotsTemplate(
              opts.footer,
              Boolean(opts.pageNumbers),
              pnSlot,
              "left"
            ),
          })
          return res.data as string
        }
      )
      return Buffer.from(data, "base64")
    },

    async toPng(html: string, page: PageOptions = {}): Promise<Buffer> {
      const data = await withCdp(
        bin(),
        html,
        page.waitMs ?? wait,
        async send => {
          const metrics = (await send("Page.getLayoutMetrics")) as {
            cssContentSize?: { width: number; height: number }
            contentSize?: { width: number; height: number }
          }
          const size = metrics.cssContentSize ?? metrics.contentSize
          const res = await send("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: true,
            ...(size
              ? {
                  clip: {
                    x: 0,
                    y: 0,
                    width: size.width,
                    height: size.height,
                    scale: page.scale ?? 2,
                  },
                }
              : {}),
          })
          return res.data as string
        }
      )
      return Buffer.from(data, "base64")
    },
  }
}
