/**
 * Node-backed `FilesystemLike` for the CLI. Matches canvakit's tight
 * interface — four methods, no extras. All paths resolve relative to
 * a base directory so the CLI can run from anywhere.
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import type { FilesystemEntry, FilesystemLike } from "@canvakit/core"

export function createLocalFs(baseDir: string): FilesystemLike {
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
      const recursive = opts?.recursive === true
      let entries: FilesystemEntry[]
      try {
        if (recursive) {
          const found = await fs.readdir(root, {
            recursive: true,
            withFileTypes: true,
          })
          entries = found.map(e => ({
            // Node's recursive readdir returns entries where `name` is
            // the leaf and `parentPath` is the containing directory.
            // Canvakit expects names relative to `root`, so reconstruct.
            name: reconstructRelative(
              e.parentPath ?? (e as unknown as { path: string }).path,
              e.name,
              root
            ),
            type: e.isDirectory() ? "directory" : "file",
          }))
        } else {
          const found = await fs.readdir(root, { withFileTypes: true })
          entries = found.map(e => ({
            name: e.name,
            type: e.isDirectory() ? "directory" : "file",
          }))
        }
      } catch {
        return []
      }
      return entries
    },
  }
}

function reconstructRelative(
  parent: string,
  name: string,
  root: string
): string {
  const full = path.join(parent, name)
  return path.relative(root, full).split(path.sep).join("/")
}
