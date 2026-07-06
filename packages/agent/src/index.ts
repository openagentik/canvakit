/**
 * @canvakit/agent — the agentic-refine engine for canvakit.
 *
 * A generic engine + one plugin PER OUTPUT TYPE (cv, report, showreel, ...).
 * The engine knows nothing about any specific type — see `types.ts` for the
 * `CanvakitPlugin` contract every plugin implements, `registry.ts` for the
 * pluggable-source dispatch, `generate.ts` / `refine.ts` for the two entry
 * points, and `critic.ts` for the injectable critic (a `StubCritic` ships
 * here; the real vision adapter lives in `critic-vision.ts`, imported
 * separately so pulling in this package never requires an LLM client).
 */

// ── Plugin contract ──────────────────────────────────────────────────
export {
  erasePlugin,
  type Artifact,
  type CanvakitPlugin,
  type Edit,
  type EditScope,
  type ErasedPlugin,
  type ParsedInput,
  type PluginContext,
  type RefineCapability,
  type RubricItem,
} from "./types.js"

// ── Registry (pluggable sources) ─────────────────────────────────────
export {
  createRegistry,
  defaultRegistry,
  staticPluginSource,
  PluginSourceRegistry,
  type PluginSource,
} from "./registry.js"

// ── generate ──────────────────────────────────────────────────────────
export {
  generate,
  InvalidPluginInputError,
  UnknownPluginTypeError,
  type GenerateOptions,
} from "./generate.js"

// ── refine ────────────────────────────────────────────────────────────
export {
  refine,
  PluginNotRefinableError,
  type RefineOptions,
  type RefineResult,
  type RefineRound,
} from "./refine.js"

// ── critic ────────────────────────────────────────────────────────────
export {
  StubCritic,
  type CritiqueResult,
  type RefineCritic,
  type StubCriticOptions,
} from "./critic.js"

// ── preview helper (for declarative plugins) ─────────────────────────
export { previewOf } from "./preview.js"

// ── deterministic page-fit (pdf) ─────────────────────────────────────
export {
  fitToPages,
  pdfPageCount,
  type FitToPagesOptions,
  type FitToPagesResult,
} from "./fit.js"
