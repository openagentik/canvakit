/**
 * Type declarations for `gen-builtin-scenes.lib.mjs` (hand-written — the
 * implementation is plain JS run standalone by `node`, outside the tsc
 * project). Mirrors `BuiltinScene` in `../src/templates/builtin-scenes.generated.ts`
 * minus the `SceneData` import (no need for a cross-package type here).
 */

export interface BuiltinSceneFile {
  id: string
  raw: string
}

export interface GeneratedBuiltinScene {
  source: string
  slots: string[]
  defaults?: Record<string, string | number | boolean>
  aliases?: string[]
}

export function readSceneFiles(scenesDir: string): BuiltinSceneFile[]

export function deriveBuiltinScenes(
  files: BuiltinSceneFile[]
): Record<string, GeneratedBuiltinScene>

export function renderGeneratedModule(
  scenes: Record<string, GeneratedBuiltinScene>
): string

export function generateBuiltinScenesModule(scenesDir: string): string
