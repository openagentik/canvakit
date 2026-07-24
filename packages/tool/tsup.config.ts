import { createTsupConfig } from "@agstudio/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/tool v0.1.0
 * canvakit render as an agentproto primitive (render_deck).
 */`,
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  splitting: false,
  dts: true,
  external: [
    "@agentproto/driver",
    "@agentproto/tool",
    "@canvakit/core",
    "@canvakit/designkit",
    "@canvakit/export",
    "zod",
  ],
  noExternal: [],
})
