import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  output: "standalone",
  // Mirror designkit's reasoning: canvakit core is pure ESM but its
  // dependency graph pulls `gray-matter` + `yaml` + `mustache`, which
  // are safe to let Turbopack bundle. No disk reads at runtime in
  // canvakit itself — the CANVAKIT.md spec file is loaded via a
  // Node-only server file (`lib/spec.ts`) that reads once at request
  // time. Flag canvakit as an external so its version of designkit
  // doesn't collide with the web app's direct import.
  // Designkit reads its preset .md files off disk via `fs.readFileSync`
  // + `import.meta.url` (see packages/design-kit/src/presets.ts). Bundling
  // rewrites the URL so the relative `../presets/*.md` lookup fails —
  // keep it external so Node resolves it from node_modules/ at runtime.
  serverExternalPackages: [
    "@canvakit/core",
    "@canvakit/designkit",
    "@agstudio/design-kit",
  ],
  // The gallery reads `templates/*.canvakit.html` at runtime. Next's
  // file-tracer doesn't discover the dynamic fs calls in lib/gallery.ts,
  // so we explicitly include the directory in the standalone output.
  outputFileTracingIncludes: {
    "/**/*": ["./templates/**/*"],
  },
}

export default nextConfig
