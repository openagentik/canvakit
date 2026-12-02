import { createTsupConfig } from "@canvakit/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/export v0.1.0
 * Export a canvakit render to HTML / HTML-zip / PNG / PDF.
 */`,
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  splitting: false,
  dts: true,
  external: ["@canvakit/core", "jszip", "pdf-lib", "pdfjs-dist"],
  noExternal: [],
})
