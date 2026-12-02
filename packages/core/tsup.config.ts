import { createTsupConfig } from "@canvakit/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/core v0.1.0
 * Template + data-source open standard.
 */`,
  entry: {
    index: "src/index.ts",
    "engines/mustache": "src/engines/mustache.ts",
  },
  format: ["esm"],
  splitting: true,
  dts: true,
  external: ["zod", "gray-matter", "mustache", "yaml", "picomatch"],
  noExternal: [],
})
