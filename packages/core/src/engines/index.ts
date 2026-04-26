/**
 * Engine exports — re-export the default Mustache engine and the
 * `Engine` type for consumers plugging in alternatives (Handlebars /
 * MDX in later phases).
 */

export { mustacheEngine } from "./mustache.js"
export type { Engine } from "../spec.js"
