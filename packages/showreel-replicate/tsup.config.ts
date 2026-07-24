import { createTsupConfig } from "@agstudio/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/showreel-replicate v0.1.0
 * Replicate-backed VisualRenderer bridge for @canvakit/showreel.
 */`,
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  splitting: false,
  dts: true,
  external: ["@canvakit/showreel", "@canvakit/showreel-agentic", "zod"],
  noExternal: [],
})
