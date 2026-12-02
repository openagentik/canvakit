// The CLI and its MCP server report the package's own version. esbuild inlines
// the JSON at build time, so the published bundle carries no runtime read.
import pkg from "../package.json" with { type: "json" }

export const CANVAKIT_CLI_VERSION: string = pkg.version
