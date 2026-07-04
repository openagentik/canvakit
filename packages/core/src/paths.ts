/**
 * Portable POSIX-style path helpers.
 *
 * canvakit deliberately avoids Node's `path` module — the render
 * pipeline runs in the browser (OPFS adapters), in workers, and in
 * Node, so path math stays dependency-free and platform-agnostic. All
 * canvakit paths are forward-slash, workspace-relative (no drive
 * letters, no backslashes).
 *
 * Path semantics (see the canvakit spec):
 *   - A child path starting with `/` is FS-ROOT-relative — the leading
 *     slashes are stripped and it resolves from the workspace root,
 *     ignoring `baseDir`.
 *   - Any other child is resolved RELATIVE to `baseDir` (the directory
 *     of the template that referenced it), with `.` / `..` segments
 *     collapsed.
 * The result is always normalised: no leading slash, no `.`/`..`
 * segments, no empty segments.
 */

/** Strip a leading run of slashes — `/a/b` → `a/b`, `a/b` → `a/b`. */
export function stripLeadingSlashes(path: string): string {
  return path.replace(/^\/+/, "")
}

/**
 * Collapse `.` / `..` / empty segments in a slash path. `..` pops the
 * previous concrete segment; a `..` that would escape the root is
 * dropped (clamped at the root, matching filesystem containment).
 */
export function normalizeSegments(path: string): string {
  const out: string[] = []
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue
    if (seg === "..") {
      out.pop()
      continue
    }
    out.push(seg)
  }
  return out.join("/")
}

/**
 * Directory portion of a path — the POSIX `dirname` for slash paths.
 * `sections/a.html` → `sections`; a bare `a.html` (or `""`) → `""`
 * (the workspace root). Leading slashes are stripped first so the
 * result is always root-relative.
 */
export function dirname(path: string | undefined): string {
  if (!path) return ""
  const clean = stripLeadingSlashes(path)
  const idx = clean.lastIndexOf("/")
  return idx < 0 ? "" : clean.slice(0, idx)
}

/**
 * Resolve `child` against `baseDir`.
 *   - `child` starting with `/` → fs-root-relative (baseDir ignored).
 *   - otherwise → joined onto `baseDir`, with `.`/`..` collapsed.
 * Always returns a normalised, root-relative path (no leading slash).
 */
export function joinPath(baseDir: string, child: string): string {
  if (child.startsWith("/")) {
    return normalizeSegments(stripLeadingSlashes(child))
  }
  const base = normalizeSegments(stripLeadingSlashes(baseDir))
  const combined = base ? `${base}/${child}` : child
  return normalizeSegments(combined)
}
