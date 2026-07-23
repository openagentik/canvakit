import { createTsupConfig } from "@agstudio/tooling/tsup/base"

export default createTsupConfig({
  banner: `/**
 * @canvakit/showreel v0.1.0
 * Generate a pitch showreel from a live web app — capture, promo scenes,
 * narration, music, ffmpeg assembly + PDF deck. Scaffold; pipeline stubs.
 */`,
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  splitting: false,
  dts: true,
  external: [
    "@canvakit/core",
    "@canvakit/designkit",
    "@canvakit/export",
    "@designkit-sh/core",
    "puppeteer-core",
    "zod",
  ],
  noExternal: [],
})
