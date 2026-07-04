// Derisk: does medium:"presentation" + CSS page-break produce a multi-slide
// 16:9 PDF via @canvakit/export's real renderer (spawns local Chrome)?
import { exportHtml } from "./src/index.ts"
import { writeFileSync } from "node:fs"

const SLIDES = [
  { h: "Slide 1 — Title", p: "Investor deck — derisk test" },
  { h: "Slide 2 — Problem", p: "Paying users churn on context cost" },
  { h: "Slide 3 — Ask", p: "€1.5M seed" },
]
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0}
  .slide{width:1280px;height:720px;box-sizing:border-box;padding:80px;
    page-break-after:always;display:flex;flex-direction:column;justify-content:center;
    font-family:sans-serif;background:#0b0b12;color:#fff}
  .slide:last-child{page-break-after:auto}
  h1{font-size:64px;margin:0 0 24px} p{font-size:32px;opacity:.8}
</style></head><body>
${SLIDES.map(s => `<section class="slide"><h1>${s.h}</h1><p>${s.p}</p></section>`).join("\n")}
</body></html>`

console.log(`Input: ${SLIDES.length} slides. Calling exportHtml(medium:"presentation")...`)
const art = await exportHtml(html, { medium: "presentation", name: "deck-test" })
const out = "/private/tmp/claude-501/-Volumes-SSDExternalMacStudio-Code-products-agentik-agentik-studio/ab08a31a-5eb4-46bb-a2d5-af4ad5b11490/scratchpad/deck-test.pdf"
writeFileSync(out, art.bytes)

const pdf = art.bytes.toString("latin1")
const pages = (pdf.match(/\/Type\s*\/Page[^s]/g) || []).length
const mediaBox = (pdf.match(/\/MediaBox\s*\[[^\]]*\]/) || ["(none)"])[0]
console.log(`format=${art.format} mime=${art.mime} bytes=${art.bytes.length}`)
console.log(`PDF pages detected = ${pages}  (expected ${SLIDES.length})`)
console.log(`first MediaBox = ${mediaBox}  (16:9 landscape ≈ [0 0 960 540] pt or 1280x720)`)
console.log(`saved → ${out}`)
process.exit(0)
