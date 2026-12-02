import { defineConfig } from "tsup"

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node18",
  clean: true,
  dts: false,
  sourcemap: true,
  banner: {
    // Shebang so the published `dist/index.js` is directly executable
    // when symlinked into `node_modules/.bin/designkit` by npm/pnpm/yarn.
    js: "#!/usr/bin/env node",
  },
})
