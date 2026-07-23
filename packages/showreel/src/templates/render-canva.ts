/**
 * `renderCanva` — the pont core: turns a resolved `SceneTemplate` + scene
 * `data` + a resolved `Brand` into a rendered HTML page, via
 * `@canvakit/core` `render()` and `@canvakit/designkit`'s
 * `designkitExtension()`. This is the junction of Axis 1 (design — the
 * resolved `Brand`) and Axis 2 (composition — the `SceneTemplate` canva):
 * `render()` marries them.
 *
 * `Brand` is already fully resolved (see `../brand/resolve.ts`) — this
 * function never touches the workspace `DesignSourceRegistry` or the
 * filesystem again. It wraps `brand` in a tiny one-scheme registry so
 * `designkitExtension` (the design↔render bridge) can contribute
 * `$design.colors.*` to the mustache context exactly like it would for a
 * `dk:`/`ws:`/`kit:` ref, without re-resolving anything.
 *
 * Font handling is intentionally NOT delegated to `designkitExtension`
 * (its `embed` mode reads font files off a filesystem path — brand fonts
 * here are typically remote URLs or `data:` URIs). Instead this ports the
 * old `renderSceneHtml`'s bespoke font-head renderer verbatim: a `data:`
 * or recognised font-file href becomes an inlined `@font-face`; anything
 * else becomes a `<link rel="stylesheet">`.
 */

import { designFrontmatterSchema } from "@designkit-sh/core"
import { render, type FilesystemLike } from "@canvakit/core"
import {
  designkitExtension,
  DesignSourceRegistry,
  type DesignArtifact,
} from "@canvakit/designkit"

import type { Brand } from "../core/index.js"
import type { SceneData, SceneTemplate } from "./registry.js"

/** Matches the old `SCENE_TEMPLATES` fallback accent (`renderer/index.ts`). */
const DEFAULT_ACCENT = "#5B8CFF"

const BRAND_SCHEME = "brand"
const BRAND_REF = `${BRAND_SCHEME}:resolved`

/**
 * A canva's `source` declares no `sources:`/`imports:` — this filesystem
 * is never touched, but `render()` requires one unconditionally.
 */
const noopFilesystem: FilesystemLike = {
  readFile() {
    return Promise.reject(
      new Error("renderCanva: a scene canva must not declare file sources")
    )
  },
  readdir() {
    return Promise.resolve([])
  },
  exists() {
    return Promise.resolve(false)
  },
  writeFile() {
    return Promise.reject(
      new Error("renderCanva: a scene canva must not write files")
    )
  },
}

/** Wrap the already-resolved `brand` as a one-shot `DesignSourceRegistry`
 *  entry, so `designkitExtension` can contribute `$design` without
 *  re-resolving the original ref (workspace/`dk:` preset lookup already
 *  happened once, in `resolveBrand`). */
function buildBrandRegistry(brand: Brand): DesignSourceRegistry {
  const registry = new DesignSourceRegistry()
  registry.register({
    scheme: BRAND_SCHEME,
    resolve: async (): Promise<DesignArtifact> => ({
      tokens: designFrontmatterSchema.parse({
        colors: { accent: DEFAULT_ACCENT, ...brand.tokens },
      }),
      fonts: brand.fonts,
    }),
  })
  return registry
}

/**
 * Render a resolved `SceneTemplate` + scene `data` under `brand` to a full
 * HTML page. `data` is merged over `template.defaults` (data wins).
 */
export async function renderCanva(
  template: SceneTemplate,
  data: SceneData,
  brand: Brand
): Promise<string> {
  const variables: SceneData = { ...template.defaults, ...data }
  const result = await render({
    template: template.source,
    templatePath: template.id,
    filesystem: noopFilesystem,
    variables,
    extensions: [
      designkitExtension({
        skipStylePrepend: true,
        registry: buildBrandRegistry(brand),
        overrideDesign: BRAND_REF,
      }),
    ],
  })
  return injectFontFaces(result.body, brand.fonts)
}

// ── Font faces — ported verbatim from the old renderer/index.ts ─────

/** Map a font-file extension to the CSS `@font-face` `format()` hint. */
function fontFaceFormat(href: string): string | null {
  const clean = href.split(/[?#]/)[0] ?? href
  const ext = clean.slice(clean.lastIndexOf(".") + 1).toLowerCase()
  switch (ext) {
    case "woff2":
      return "woff2"
    case "woff":
      return "woff"
    case "ttf":
      return "truetype"
    case "otf":
      return "opentype"
    default:
      return null
  }
}

/** Escape a value for safe interpolation inside a single-quoted CSS
 *  string (font family or `url('…')`). Hex-escapes angle brackets +
 *  newlines so the value can never break out of the enclosing
 *  `<style>` element or the CSS string. */
function cssEscape(value: string): string {
  return value.replace(/[\\'\n\r<>]/g, ch => {
    switch (ch) {
      case "\\":
        return "\\\\"
      case "'":
        return "\\'"
      case "\n":
        return "\\A "
      case "\r":
        return "\\D "
      case "<":
        return "\\3C "
      default:
        return "\\3E "
    }
  })
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * Render `brand.fonts` into `<head>` markup: a face whose `href` is a
 * `data:` URI or points at a recognised font-file extension becomes an
 * inlined `@font-face`; a face whose `href` points at a stylesheet (e.g.
 * a Google Fonts URL) becomes a `<link rel="stylesheet">`. A face with no
 * `href` is skipped. Absent `brand.fonts`, renders nothing.
 */
function renderFontFacesHead(fonts: Brand["fonts"]): string {
  if (!fonts || fonts.length === 0) return ""
  const faceBlocks: string[] = []
  const linkTags: string[] = []
  for (const font of fonts) {
    if (!font.href) continue
    const isDataUri = font.href.startsWith("data:")
    const format = isDataUri ? null : fontFaceFormat(font.href)
    if (!isDataUri && !format) {
      linkTags.push(
        `<link rel="stylesheet" href="${escapeHtmlAttr(font.href)}">`
      )
      continue
    }
    const urlLiteral = `url('${cssEscape(font.href)}')`
    const src = format ? `${urlLiteral} format('${format}')` : urlLiteral
    const family = cssEscape(font.family)
    const weights =
      font.weights && font.weights.length > 0 ? font.weights : [400]
    for (const weight of weights) {
      faceBlocks.push(
        `@font-face { font-family: '${family}'; font-weight: ${weight}; ` +
          `font-style: normal; font-display: swap; src: ${src}; }`
      )
    }
  }
  const styleBlock =
    faceBlocks.length > 0 ? `<style>${faceBlocks.join("\n")}</style>` : ""
  return [...linkTags, styleBlock].filter(Boolean).join("\n")
}

/** Insert `brand.fonts` markup just before `</head>` when present; else
 *  prepend (a canva with no document shell at all). No-op when the
 *  brand carries no fonts. */
function injectFontFaces(html: string, fonts: Brand["fonts"]): string {
  const head = renderFontFacesHead(fonts)
  if (!head) return html
  const closeHead = html.search(/<\/head\s*>/i)
  if (closeHead >= 0) {
    return `${html.slice(0, closeHead)}${head}\n${html.slice(closeHead)}`
  }
  return `${head}\n${html}`
}
