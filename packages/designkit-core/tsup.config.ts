import { createTsupConfig } from "@canvakit/tooling/tsup/base"

/**
 * Pure DESIGN.md core: schema + parse + css + preview at `.`, presets at
 * `./presets`. The 10 `presets/*.md` files are inlined at build time via
 * esbuild's `text` loader (`loader: { ".md": "text" }`) so
 * `getBuiltinPresets()` runs zero filesystem calls at runtime — the
 * compiled dist runs unchanged in Node, Cloud Run, Vercel, Workers, edge,
 * or the browser.
 */
export default createTsupConfig({
  banner: `/**
 * @designkit-sh/core v0.1.0
 * DESIGN.md parser + token → CSS-var emitter + preview renderer.
 */`,
  entry: {
    index: "src/index.ts",
    presets: "src/presets.ts",
  },
  format: ["esm"],
  splitting: true,
  dts: true,
  clean: true,
  external: ["zod", "gray-matter"],
  noExternal: [],
  loader: {
    ".md": "text",
  },
})
