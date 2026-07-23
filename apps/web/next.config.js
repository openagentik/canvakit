import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Monorepo root. This app lives at
// projects/openagentik/canvakit/apps/web, so the repo root is 5 levels up
// (web → apps → canvakit → openagentik → projects → repo root). Kept as a
// single constant so the Ph2 OSS relocation only touched the depth once.
const repoRoot = path.join(__dirname, "../../../../..")

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pin Turbopack's workspace root to the monorepo root. Next 16 otherwise
  // infers it and, from this now-deeper path, failed to resolve
  // next/package.json ("inferred your workspace root, but it may not be
  // correct"). Explicit root keeps the build deterministic.
  turbopack: {
    root: repoRoot,
  },
  // @tailwindcss/node and lightningcss use native .node binaries — they cannot
  // be bundled by Turbopack. Keep them as runtime externals so Node resolves
  // them from node_modules at request time.
  serverExternalPackages: [
    "@tailwindcss/node",
    "@tailwindcss/oxide",
    "lightningcss",
  ],
  output: "standalone",
  // Pin the tracing root to the monorepo root so the standalone
  // server.js lands at the deterministic path the Docker assembly relies on.
  outputFileTracingRoot: repoRoot,
  // Let Turbopack bundle the workspace packages inline. The web app uses only
  // pure helpers (parseTemplate, designkitExtension, getBuiltinPreset[s]); the
  // fs-reading code lives in @canvakit/cli, which isn't in this import graph.
  // Bundling avoids the standalone pitfall where nft fails to copy a
  // pnpm-symlinked workspace package into the traced node_modules.
  //
  // The gallery reads `templates/*.canvakit.html` at runtime via lib/gallery.ts;
  // Next's file-tracer misses dynamic disk reads, so include the dir explicitly.
  outputFileTracingIncludes: {
    "/**/*": ["./templates/**/*"],
  },
}

export default nextConfig
