import { createTsupConfig } from "@canvakit/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/designkit v0.1.0
 * Optional bridge: load active DESIGN.md, attach $design + CSS vars to canvakit context.
 */`,
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  splitting: true,
  dts: true,
  external: [
    "@canvakit/core",
    "@designkit-sh/core",
    "@designkit-sh/core/presets",
    "@tailwindcss/node",
    "tailwindcss",
  ],
  noExternal: [],
})
