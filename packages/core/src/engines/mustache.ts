/**
 * Mustache — the default canvakit render engine.
 *
 * Shape matches the core `Engine` contract: a single async function
 * from `(body, context) => string`. Returns whatever Mustache emits;
 * no frontmatter re-processing here — that's the render pipeline's
 * job.
 *
 * Default HTML escaping is ON (the Mustache default). Templates opt
 * into raw HTML with `{{{ }}}` where they deliberately embed it.
 *
 * `_data` is pre-attached by the render pipeline before calling the
 * engine — the safe-JSON embed lives next to the context merge so
 * custom engines can share it. See `./safe-json.ts`.
 */

import Mustache from "mustache"
import type { Engine } from "../spec.js"

export const mustacheEngine: Engine = async (body, context) => {
  return Mustache.render(body, context)
}
