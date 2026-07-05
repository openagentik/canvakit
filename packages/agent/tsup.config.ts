import { createTsupConfig } from "@agstudio/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/agent v0.1.0
 * Agentic refine engine for canvakit — plugin registry + render/refine loop.
 */`,
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  splitting: true,
  dts: true,
  external: ["@canvakit/core", "@canvakit/export", "zod"],
  noExternal: [],
})
