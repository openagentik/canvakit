/**
 * Cover-page helpers for `document`-medium PDFs. Pure (no browser) so they're
 * unit-testable; the actual render happens in {@link renderDocumentPdf}.
 *
 * `document.cover` is the knob:
 *   - a string → used verbatim as the cover HTML
 *   - `true`   → a minimal branded cover built from the export `name`
 *   - omitted / `false` → no cover (TOC + page numbers still apply)
 */

const escapeHtml = (s: string): string =>
  s.replace(
    /[&<>"]/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c
  )

/** "q2-board-deck" → "Q2 Board Deck" for the auto cover title. */
export function titleize(name: string): string {
  return (
    name
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\b\w/g, c => c.toUpperCase()) || "Document"
  )
}

/** A minimal branded cover page for `document.cover: true`. */
export function autoCoverHtml(name: string, subtitle?: string): string {
  const sub = subtitle
    ? `<p style="margin:1.5rem 0 0;font:400 16px/1.4 ui-sans-serif,system-ui,sans-serif;color:#9aa3b2;letter-spacing:.03em">${escapeHtml(subtitle)}</p>`
    : ""
  return (
    `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">` +
    `<div style="height:100vh;display:flex;flex-direction:column;justify-content:center;` +
    `align-items:center;text-align:center;padding:0 12%;box-sizing:border-box;background:#0f172a;color:#fff">` +
    `<h1 style="margin:0;font:700 44px/1.15 Georgia,'Times New Roman',serif;letter-spacing:-.01em">${escapeHtml(titleize(name))}</h1>` +
    sub +
    `</div></body></html>`
  )
}

/** Resolve the cover HTML from the `cover` knob (string verbatim, `true` = auto). */
export function resolveCover(
  cover: string | boolean | undefined,
  name: string,
  subtitle?: string
): string | undefined {
  if (typeof cover === "string") return cover
  if (cover === true) return autoCoverHtml(name, subtitle)
  return undefined
}
