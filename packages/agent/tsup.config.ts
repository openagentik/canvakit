import { createTsupConfig } from "@canvakit/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/agent v0.1.0
 * Agentic refine engine for canvakit — plugin registry + render/refine loop.
 */`,
  entry: {
    index: "src/index.ts",
    "critic-vision": "src/critic-vision.ts",
  },
  format: ["esm"],
  splitting: true,
  dts: true,
  external: ["@anthropic-ai/sdk", "@canvakit/core", "@canvakit/export", "zod"],
  noExternal: [],
})
