/**
 * A minimal Node-backed `FilesystemLike` for declarative plugins that render
 * from disk. Same four-method surface `@canvakit/core` defines; paths resolve
 * against a base dir so a plugin can render a template + its file sources from
 * wherever the caller's `cwd` points. Mirrors the CLI's own `createLocalFs`
 * (kept local here so the plugin doesn't depend on the CLI package).
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import type { FilesystemEntry, FilesystemLike } from "@canvakit/core"

export function createNodeFs(baseDir: string): FilesystemLike {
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
    async readdir(p, opts): Promise<FilesystemEntry[]> {
      const root = resolve(p)
      if (opts?.recursive === true) {
        const found = await fs.readdir(root, {
          recursive: true,
          withFileTypes: true,
        })
        return found.map(e => ({
          name: path.relative(
            root,
            path.join(e.parentPath ?? root, e.name)
          ),
          type: e.isDirectory() ? "directory" : "file",
        }))
      }
      const found = await fs.readdir(root, { withFileTypes: true })
      return found.map(e => ({
        name: e.name,
        type: e.isDirectory() ? "directory" : "file",
      }))
    },
  }
}
