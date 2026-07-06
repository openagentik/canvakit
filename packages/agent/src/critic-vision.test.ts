import { describe, it, expect } from "vitest"
import { createVisionCritic } from "./critic-vision.js"
import type { EditScope, RubricItem } from "./types.js"

const RUBRIC: RubricItem[] = [
  { id: "one-page", criterion: "Fits on one page.", weight: 3 },
]
const SCOPE: EditScope = {
  fields: ["design", "fonts", "photo", "variables"],
  notes: "presentation only",
}
const PNG = Buffer.from("fake-png-bytes")

describe("createVisionCritic", () => {
  it("parses a JSON verdict and keeps in-scope edits", async () => {
    const critic = createVisionCritic({
      complete: async () =>
        JSON.stringify({
          done: false,
          notes: "overflows to a 2nd page",
          edits: [{ path: "variables.density", value: 0.92, reason: "shrink to fit" }],
        }),
    })
    const r = await critic.critique(PNG, RUBRIC, SCOPE)
    expect(r.done).toBe(false)
    expect(r.edits).toEqual([{ path: "variables.density", value: 0.92, reason: "shrink to fit" }])
    expect(r.notes).toContain("overflows")
  })

  it("tolerates prose / code fences around the JSON", async () => {
    const critic = createVisionCritic({
      complete: async () =>
        'Here is my verdict:\n```json\n{ "done": true, "notes": "looks good", "edits": [] }\n```',
    })
    const r = await critic.critique(PNG, RUBRIC, SCOPE)
    expect(r.done).toBe(true)
    expect(r.edits).toEqual([])
  })

  it("drops out-of-scope edits and notes them", async () => {
    const critic = createVisionCritic({
      complete: async () =>
        JSON.stringify({
          done: false,
          notes: "trim it",
          edits: [
            { path: "dataPath", value: "evil.json" }, // out of scope
            { path: "fonts", value: "link" }, // in scope
          ],
        }),
    })
    const r = await critic.critique(PNG, RUBRIC, SCOPE)
    expect(r.edits).toEqual([{ path: "fonts", value: "link" }])
    expect(r.notes).toContain("dropped out-of-scope edits: dataPath")
  })

  it("converges (done) when EVERY proposed edit is out of scope", async () => {
    const critic = createVisionCritic({
      complete: async () =>
        JSON.stringify({ done: false, notes: "x", edits: [{ path: "summary", value: "nope" }] }),
    })
    const r = await critic.critique(PNG, RUBRIC, SCOPE)
    expect(r.done).toBe(true)
    expect(r.edits).toEqual([])
  })

  it("converges when the model says not-done but proposes no edits (no zero-diff spin)", async () => {
    const critic = createVisionCritic({
      complete: async () => JSON.stringify({ done: false, notes: "hmm", edits: [] }),
    })
    const r = await critic.critique(PNG, RUBRIC, SCOPE)
    expect(r.done).toBe(true)
    expect(r.edits).toEqual([])
  })

  it("does not crash on an unparseable verdict — stops instead", async () => {
    const critic = createVisionCritic({ complete: async () => "the model rambled, no json" })
    const r = await critic.critique(PNG, RUBRIC, SCOPE)
    expect(r.done).toBe(true)
    expect(r.edits).toEqual([])
    expect(r.notes).toMatch(/unparseable/)
  })

  it("caps edits at maxEdits", async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ path: `variables.k${i}`, value: i }))
    const critic = createVisionCritic({
      maxEdits: 3,
      complete: async () => JSON.stringify({ done: false, notes: "", edits: many }),
    })
    const r = await critic.critique(PNG, RUBRIC, SCOPE)
    expect(r.edits).toHaveLength(3)
  })
})
