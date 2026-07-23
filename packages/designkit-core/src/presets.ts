/**
 * Built-in DESIGN.md presets shipped with the package.
 *
 * The `.md` files under `packages/design-kit/presets/` are imported
 * and **inlined at build time** via esbuild's `text` loader (see
 * `tsup.config.ts` — `loader: { ".md": "text" }`). This means
 * `getBuiltinPresets()` runs zero filesystem calls at runtime — the
 * preset source strings ship inside `dist/presets.mjs`.
 *
 * This is a deliberate move away from the earlier `readFileSync`
 * approach: that required `dist/presets.mjs` and `presets/*.md` to
 * maintain their relative layout at runtime, which breaks on pruned
 * deployments (Cloud Run container had `/out/full/packages/…`
 * captured in `import.meta.url`, resulting in ENOENT on every
 * preset). Inlining sidesteps path resolution entirely — the same
 * compiled dist runs in Node, Cloud Run, Vercel, Workers, edge, or
 * the browser.
 */

import atelierMd from "../presets/atelier.md"
import boldTechMd from "../presets/bold-tech.md"
import classicMd from "../presets/classic.md"
import coreMd from "../presets/core.md"
import forgeMd from "../presets/forge.md"
import heritageMd from "../presets/heritage.md"
import modernMinimalMd from "../presets/modern-minimal.md"
import neonGridMd from "../presets/neon-grid.md"
import pastelMd from "../presets/pastel.md"
import workshopMd from "../presets/workshop.md"

export interface BuiltinPreset {
  id: string
  name: string
  source: string
}

const PRESET_IDS = [
  "core",
  "workshop",
  "forge",
  "pastel",
  "classic",
  "heritage",
  "modern-minimal",
  "bold-tech",
  "atelier",
  "neon-grid",
] as const

const DISPLAY_NAMES: Record<(typeof PRESET_IDS)[number], string> = {
  core: "Core",
  workshop: "Workshop",
  forge: "Forge",
  pastel: "Pastel",
  classic: "Classic",
  heritage: "Heritage",
  "modern-minimal": "Modern Minimal",
  "bold-tech": "Bold Tech",
  atelier: "Atelier",
  "neon-grid": "Neon Grid",
}

const PRESET_SOURCES: Record<(typeof PRESET_IDS)[number], string> = {
  core: coreMd,
  workshop: workshopMd,
  forge: forgeMd,
  pastel: pastelMd,
  classic: classicMd,
  heritage: heritageMd,
  "modern-minimal": modernMinimalMd,
  "bold-tech": boldTechMd,
  atelier: atelierMd,
  "neon-grid": neonGridMd,
}

/**
 * Build a parents-map containing every preset that may appear in an
 * `extends:` chain. Pass to `parseDesign(source, { parents })` when
 * parsing a kit that extends another built-in preset (e.g. `guilde`
 * extending `core`).
 */
export function getBuiltinPresetParents(): Map<string, string> {
  const out = new Map<string, string>()
  for (const id of PRESET_IDS) {
    out.set(id, PRESET_SOURCES[id])
  }
  return out
}

let cache: BuiltinPreset[] | null = null

export function getBuiltinPresets(): BuiltinPreset[] {
  if (cache) return cache
  cache = PRESET_IDS.map(id => ({
    id,
    name: DISPLAY_NAMES[id],
    source: PRESET_SOURCES[id],
  }))
  return cache
}

export function getBuiltinPreset(id: string): BuiltinPreset | undefined {
  return getBuiltinPresets().find(p => p.id === id)
}
