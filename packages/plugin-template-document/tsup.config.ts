import { createTsupConfig } from "@canvakit/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/plugin-template-document v0.1.0
 * The declarative \`template_document\` output-type plugin for @canvakit/agent.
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
