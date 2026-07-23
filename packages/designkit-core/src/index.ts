/**
 * @designkit-sh/core — the pure reference implementation of the
 * designkit.sh open standard.
 *
 * Parse DESIGN.md files, resolve token references, emit CSS custom
 * properties, render a self-contained preview. zod + gray-matter only —
 * no React, no node builtins — so it runs in Node, Cloud Run, Vercel,
 * Workers, edge, or the browser. Presets live at `./presets` to keep
 * this entry free of the (build-time-inlined) markdown payload.
 */

export {
  designFrontmatterSchema,
  colorsSchema,
  typographySchema,
  componentsSchema,
  type DesignFrontmatter,
  type FontRule,
  type ParsedDesign,
} from "./schema.js"

export {
  parseDesign,
  DesignValidationError,
  type ParseDesignOptions,
} from "./parse.js"

export { toCssVars, toCssVarMap, sanitizeCssValue } from "./css.js"

export { renderPreviewHtml, type PreviewOptions } from "./preview-template.js"
