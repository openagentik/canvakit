/**
 * `canvakit init <name>` — scaffold a starter canvakit template in the
 * current directory. Produces `<name>.canvakit.html` with enough
 * frontmatter to round-trip through `validate` and `render`.
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"
import chalk from "chalk"

export interface InitOptions {
  name?: string
  cwd?: string
}

const STARTER = (name: string) => `---
template: true
name: ${name}
version: 0.1.0
description: A starter canvakit template.
variables:
  title: "Hello, canvakit"
dataSources:
  note:
    kind: static
    value: "Edit this template and re-run 'canvakit render' to see changes."
---
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>{{title}}</title>
    <style>
      body { font-family: system-ui, sans-serif; padding: 2rem; max-width: 40rem; margin: 0 auto; color: #222; }
      h1 { margin-bottom: 0.25rem; }
      p  { line-height: 1.6; color: #555; }
      code { background: #f4f4f4; padding: 0.125rem 0.25rem; border-radius: 3px; }
    </style>
  </head>
  <body>
    <h1>{{title}}</h1>
    <p>{{note}}</p>
    <p>Try adding a <code>kind: file</code> source pointing at a local markdown file, or a <code>kind: query</code> source with a glob pattern.</p>
    <script id="canvas-data" type="application/json">{{{_data}}}</script>
  </body>
</html>
`

export async function runInit(
  nameArg: string | undefined,
  options: InitOptions = {}
): Promise<number> {
  const cwd = options.cwd ?? process.cwd()
  const name =
    nameArg ?? options.name ?? path.basename(cwd).replace(/[^a-z0-9-]/gi, "-")
  const filename = `${name}.canvakit.html`
  const dest = path.resolve(cwd, filename)

  const exists = await fs
    .access(dest)
    .then(() => true)
    .catch(() => false)
  if (exists) {
    console.error(
      chalk.red(
        `canvakit init: ${filename} already exists — choose a different name`
      )
    )
    return 1
  }

  await fs.writeFile(dest, STARTER(name))
  console.log(chalk.green(`created ${filename}`))
  console.log(
    `\nNext:\n  canvakit render ${filename}\n  canvakit validate ${filename}`
  )
  return 0
}
