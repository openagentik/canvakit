import { createTsupConfig } from "@agstudio/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/showreel-remotion v0.1.0
 * Remotion-backed VisualRenderer bridge for @canvakit/showreel.
 */`,
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  splitting: false,
  dts: true,
  external: [
    "@agstudio/render-core",
    "@canvakit/showreel",
    "react",
    "react-dom",
    "remotion",
    "zod",
  ],
  noExternal: [],
})
