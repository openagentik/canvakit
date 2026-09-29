/**
 * @canvakit/showreel — public barrel.
 *
 * The core contract (schema + MeasuredTimeline + validateConfig) is frozen;
 * browser/scenes/audio/assemble are the pipeline stages; orchestrate wires
 * them end-to-end behind `runShowreel`.
 */

// Core contract — the frozen piece.
export * from "./core/index.js"

// Brand resolution — the showreel↔designkit seam.
export * from "./brand/index.js"

// Scene templates — a scene IS a canvakit-core canva.
export * from "./templates/index.js"

// Pipeline stages.
export * from "./browser/index.js"
export * from "./renderer/index.js"
export * from "./scenes/index.js"
export * from "./clips/index.js"
export * from "./audio/index.js"
export * from "./assemble/index.js"

// Core orchestrator — wires the stages end-to-end from a ShowreelConfig.
export * from "./orchestrate/index.js"
