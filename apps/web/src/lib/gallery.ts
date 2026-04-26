/**
 * Gallery loader — reads the `apps/canvakit/web/templates/` directory
 * on the server and returns a list of {slug, raw, frontmatter} for the
 * gallery and detail routes.
 *
 * Server-side only (uses fs). Keep any usage inside an async React
 * Server Component or route handler.
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import { parseTemplate, type ParsedTemplate } from "@canvakit/core"

const TEMPLATES_DIR = path.join(process.cwd(), "templates")

export interface GalleryEntry {
  slug: string
  filename: string
  raw: string
  template: ParsedTemplate
}

export async function listGallery(): Promise<GalleryEntry[]> {
  const files = await walkTemplates(TEMPLATES_DIR)
  const entries = await Promise.all(
    files.map(async filename => {
      const full = path.join(TEMPLATES_DIR, filename)
      const raw = await fs.readFile(full, "utf-8")
      const { template } = parseTemplate(raw, filename)
      if (!template) return null
      const leaf = filename.split("/").pop() ?? filename
      const slug = (
        template.frontmatter.name ?? leaf.replace(/\.canvakit\.(html|md)$/, "")
      ).replace(/\.canvakit\.(html|md)$/, "")
      return { slug, filename, raw, template }
    })
  )
  return entries.filter((e): e is GalleryEntry => e !== null)
}

/**
 * Recursively walk TEMPLATES_DIR and return paths relative to it for
 * every `*.canvakit.{html,md}` file. Skips hidden directories.
 */
async function walkTemplates(root: string): Promise<string[]> {
  let entries: Array<{ name: string; type?: "file" | "directory" }> = []
  try {
    const raw = await fs.readdir(root, { recursive: true, withFileTypes: true })
    entries = raw.map(e => ({
      name: path
        .relative(
          root,
          path.join(
            e.parentPath ?? (e as unknown as { path: string }).path,
            e.name
          )
        )
        .split(path.sep)
        .join("/"),
      type: e.isDirectory() ? "directory" : "file",
    }))
  } catch {
    return []
  }
  return entries
    .filter(e => e.type === "file")
    .map(e => e.name)
    .filter(
      name =>
        (name.endsWith(".canvakit.html") || name.endsWith(".canvakit.md")) &&
        !name.split("/").some(seg => seg.startsWith("."))
    )
}

export async function getGalleryEntry(
  slug: string
): Promise<GalleryEntry | null> {
  const all = await listGallery()
  return all.find(e => e.slug === slug) ?? null
}
