/**
 * @canvakit/showreel — public barrel.
 *
 * Scaffold: the core contract (schema + MeasuredTimeline + validateConfig)
 * is frozen; the pipeline stages (browser/scenes/audio/assemble) are typed
 * stubs whose bodies throw until the real pipeline is branched in.
 */

// Core contract — the frozen piece.
export * from "./core/index.js"

// Pipeline stages (stubs).
export * from "./browser/index.js"
export * from "./scenes/index.js"
export * from "./audio/index.js"
export * from "./assemble/index.js"
