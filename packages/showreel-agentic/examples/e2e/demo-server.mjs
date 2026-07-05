#!/usr/bin/env node
/**
 * Tiny throwaway HTTP server for the e2e showreel's `capture` item — serves
 * one page with a `[data-tid="explore"]` button that reveals a
 * `[data-tid="ready-done"]` node ~400ms after click, so the capture's
 * `waitFor` step has something real to wait on.
 */

import { createServer } from "node:http"

const PORT = Number(process.env.DEMO_PORT ?? 4321)
const HOST = "127.0.0.1"

const PAGE_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Naia — live demo</title>
    <style>
      * { box-sizing: border-box; }
      html, body { margin: 0; height: 100%; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0a0a0f; color: #e6e6f0; display: flex; align-items: center; justify-content: center; }
      button { font-size: 1.5rem; padding: 1rem 2rem; border-radius: 999px; border: none; background: #5B8CFF; color: #fff; cursor: pointer; }
      #done { margin-top: 2rem; font-size: 1.25rem; opacity: 0; transition: opacity 200ms; }
      #done.visible { opacity: 1; }
    </style>
  </head>
  <body data-ready="true">
    <div style="text-align:center">
      <button
        data-tid="explore"
        onclick="setTimeout(function () {
          var d = document.getElementById('done');
          d.setAttribute('data-tid', 'ready-done');
          d.classList.add('visible');
          d.textContent = 'Naia is listening.';
        }, 400)"
      >Talk to Naia</button>
      <div id="done"></div>
    </div>
  </body>
</html>`

const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html" })
  res.end(PAGE_HTML)
})

server.listen(PORT, HOST, () => {
  console.log(`demo-server: listening on http://${HOST}:${String(PORT)}`)
})

process.on("SIGTERM", () => server.close(() => process.exit(0)))
process.on("SIGINT", () => server.close(() => process.exit(0)))
