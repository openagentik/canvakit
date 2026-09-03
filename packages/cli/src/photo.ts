/**
 * Resolve a `--photo` CLI value into what a résumé template actually
 * consumes: a data-URI or a remote URL. Mirrors `@canvakit/plugin-cv`'s
 * `resolvePhoto` (kept local here so the CLI doesn't depend on the plugin
 * package) — a value that already looks like a data-URI/URL passes through
 * unchanged; anything else is treated as a FILE PATH to the real photo asset
 * and read + base64-embedded here, so a dossier's data JSON references
 * `"./assets/headshot-face.png"` instead of duplicating a multi-KB base64
 * blob into every tailored CV.
 */

import { promises as fs } from "node:fs"
import { extname, isAbsolute, resolve } from "node:path"

const DATA_URI_RE = /^data:/i
const REMOTE_URL_RE = /^https?:\/\//i
const PHOTO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
}

async function readFileAsBase64(absPath: string): Promise<string> {
  const bytes = await fs.readFile(absPath)
  return bytes.toString("base64")
}

/**
 * `cwd`-relative first, then template-relative (mirrors `--data`'s own
 * override resolution in `export.ts`). An OS-absolute value is read
 * directly — photo assets often live outside the template's own directory
 * (e.g. a shared `assets/` folder one level up from a per-dossier JSON).
 */
export async function resolvePhotoVariable(
  cwd: string,
  absTemplatePath: string,
  photo: string
): Promise<string> {
  if (DATA_URI_RE.test(photo) || REMOTE_URL_RE.test(photo)) return photo

  const ext = extname(photo).toLowerCase()
  const mime = PHOTO_MIME_BY_EXT[ext]
  if (!mime) {
    throw new Error(
      `canvakit export: --photo "${photo}" is not a data-URI/URL and has ` +
        `an unrecognised image extension (expected one of: ` +
        `${Object.keys(PHOTO_MIME_BY_EXT).join(", ")})`
    )
  }

  if (isAbsolute(photo)) {
    try {
      const bytes = await readFileAsBase64(photo)
      return `data:${mime};base64,${bytes}`
    } catch {
      throw new Error(`canvakit export: --photo file not found: "${photo}"`)
    }
  }

  const cwdCandidate = resolve(cwd, photo)
  try {
    const bytes = await readFileAsBase64(cwdCandidate)
    return `data:${mime};base64,${bytes}`
  } catch {
    /* fall through to template-relative */
  }

  const templateDir = resolve(absTemplatePath, "..")
  const templateCandidate = resolve(templateDir, photo)
  try {
    const bytes = await readFileAsBase64(templateCandidate)
    return `data:${mime};base64,${bytes}`
  } catch {
    throw new Error(
      `canvakit export: --photo file not found: "${photo}" — looked ` +
        `cwd-relative ("${cwdCandidate}") and template-relative ` +
        `("${templateCandidate}").`
    )
  }
}
