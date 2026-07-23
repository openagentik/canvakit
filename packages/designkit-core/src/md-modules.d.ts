/**
 * Ambient types so `import md from "./foo.md"` typechecks. The tsup
 * config wires esbuild's `text` loader for `.md`, which turns the
 * import into a `string` at build time — see `tsup.config.ts` + the
 * inline preset loader in `presets.ts`.
 */
declare module "*.md" {
  const content: string
  export default content
}
