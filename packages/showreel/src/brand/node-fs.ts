/**
 * Node-backed filesystem for `resolveBrand`'s `ctx.fs` — the default used
 * by `runShowreel`/`runShowreelWith` when no `deps.fs` is injected. Only
 * exercised for `ws:`/`kit:` brand refs (`dk:` presets need no fs at all);
 * a `dk:`-only config never touches this. Mirrors `@canvakit/cli`'s
 * `local-fs.ts` — duplicated rather than imported because showreel has no
 * dependency edge onto the CLI package (and shouldn't grow one).
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"

import type { ResolveBrandContext } from "./resolve.js"

function entryType(isDirectory: boolean): "file" | "directory" {
  return isDirectory ? "directory" : "file"
}

export function createLocalFs(baseDir: string): ResolveBrandContext["fs"] {
  const abs = path.resolve(baseDir)
  const resolve = (p: string) => path.resolve(abs, p.replace(/^\/+/, ""))

  return {
    async readFile(p) {
      return fs.readFile(resolve(p))
    },
    async writeFile(p, contents) {
      const full = resolve(p)
      await fs.mkdir(path.dirname(full), { recursive: true })
      await fs.writeFile(full, contents)
    },
    async exists(p) {
      try {
        await fs.access(resolve(p))
        return true
      } catch {
        return false
      }
    },
    async readdir(p, opts) {
      const root = resolve(p)
      try {
        const found = await fs.readdir(root, {
          recursive: opts?.recursive === true,
          withFileTypes: true,
        })
        return found.map(e => ({
          name:
            opts?.recursive === true
              ? path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/")
              : e.name,
          type: entryType(e.isDirectory()),
        }))
      } catch {
        return []
      }
    },
  }
}
