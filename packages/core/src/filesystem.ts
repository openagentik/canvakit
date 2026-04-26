/**
 * FilesystemLike — the minimal filesystem surface canvakit depends on.
 *
 * Kept tight on purpose: four methods, no globs, no streaming, no
 * metadata, no watch, no symlink semantics. Anything richer should be
 * modelled as a `kind: tool` source rather than a filesystem extension,
 * so S3 / Git / in-memory / browser-opfs adapters stay trivial.
 *
 * `readdir` accepts `{ recursive: true }` because canvakit's `query`
 * resolver walks subtrees. Adapters that don't support recursion
 * natively can emulate via repeated `readdir` calls or refuse the
 * option — in which case the `query` resolver degrades to the top-level
 * directory only. Return shape matches `fs.Dirent`-like so adapters can
 * pass through node's own readdir with `withFileTypes: true`.
 *
 * `readFile` returns `string | Uint8Array` so the caller can choose how
 * to decode (text formats decode as UTF-8; binaries pass through).
 */
export interface FilesystemLike {
  readFile(path: string): Promise<string | Uint8Array>
  readdir(
    path: string,
    opts?: { recursive?: boolean }
  ): Promise<ReadonlyArray<FilesystemEntry>>
  exists(path: string): Promise<boolean>
  writeFile(path: string, contents: string | Uint8Array): Promise<void>
}

export interface FilesystemEntry {
  /** Name (for non-recursive readdir) or path relative to the dir (recursive). */
  name: string
  type?: "file" | "directory"
}

/**
 * Read a path and return UTF-8 text. The single utility we need in
 * several places — most template / source / format code wants text.
 */
export async function readText(
  fs: FilesystemLike,
  path: string
): Promise<string> {
  const raw = await fs.readFile(path)
  return typeof raw === "string" ? raw : new TextDecoder("utf-8").decode(raw)
}
