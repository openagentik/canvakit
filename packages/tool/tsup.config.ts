import { createTsupConfig } from "@agstudio/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/tool v0.1.0
 * canvakit render as an agentproto primitive (render_deck).
 */`,
  entry: {
    index: "src/index.ts",
    // `src/cli.ts` starts with a `#!/usr/bin/env node` hashbang; esbuild
    // detects and hoists it to the literal first line of `dist/cli.mjs`,
    // ahead of the shared `banner` below (which is global to the build, not
    // per-entry) — so it stays executable without a separate tsup config.
    cli: "src/cli.ts",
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
