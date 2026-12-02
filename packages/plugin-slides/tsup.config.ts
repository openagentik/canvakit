import { createTsupConfig } from "@canvakit/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/plugin-slides v0.1.0
 * The declarative \`slides\` output-type plugin for @canvakit/agent.
 */`,
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  splitting: true,
  dts: true,
  external: [
    "@canvakit/agent",
    "@canvakit/core",
    "@canvakit/designkit",
    "@canvakit/export",
    "zod",
  ],
  noExternal: [],
})
