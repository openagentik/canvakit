import { defineConfig } from "tsup"

/**
 * Configuration tsup de base réutilisable pour tous les packages d'intégration
 * Fournit une configuration standard avec support pour les bannières personnalisées
 */
export const createTsupConfig = (options = {}) => {
  const { banner = "", external = [], ...customOptions } = options

  return defineConfig({
    entry: ["src/index.ts"],
    format: ["cjs", "esm"],
    // tsup bundles d.ts via rollup-dts WITHOUT resolving external types
    // (no `{ resolve: true }`). Resolving inlines types from node_modules
    // and adds 30s–5min per package; dropping it cuts most packages from
    // ~30–100s to under 5s while keeping d.ts paths aligned with tsup's
    // flattened entry names. Packages that prefer tsc-only should set
    // `dts: false` and run `tsc -p tsconfig.build.json` after tsup.
    dts: true,
    splitting: false,
    sourcemap: true,
    clean: true,
    minify: false,
    target: "es2022",
    outDir: "dist",
    tsconfig: "./tsconfig.json",
    watch: process.env.NODE_ENV === "development",
    external,
    banner: banner ? { js: banner } : undefined,
    outExtension({ format }) {
      return {
        js: format === "cjs" ? ".js" : ".mjs",
      }
    },
    esbuildOptions(options) {
      options.sourcesContent = true
    },
    treeshake: true,
    define: {
      __VERSION__: JSON.stringify("1.0.0"),
    },
    ...customOptions,
  })
}

export default createTsupConfig()
