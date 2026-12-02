# @canvakit/agent

The agentic-refine **engine** for canvakit: a generic plugin registry plus a
`render → screenshot → critique → edit → re-render` loop, decoupled from any
specific output type. The engine knows nothing about CVs, reports, or slides —
each of those is a **plugin** that defines its own I/O and taps this engine.

```
@canvakit/agent          ← this package: engine + contract + registry (no output types)
   ↑ implemented by
@canvakit/plugin-cv       ← one plugin PER type (cv), defines CvInput + rubric
@canvakit/plugin-report   ← (add more the same way — see the skill below)
@canvakit/showreel-*      ← CODE-tier plugins (bespoke video pipeline)
```

## The two entry points

```ts
import { generate, refine, defaultRegistry } from "@canvakit/agent"
import { register } from "@canvakit/plugin-cv"

register() // adds the "cv" type to defaultRegistry

// One-shot: resolve type → validate input → render.
const pdf = await generate("cv", { templatePath, dataPath }, { ctx: { cwd } })

// Agentic: render → preview(png) → critic → bounded edit → re-render, N rounds.
const result = await refine("cv", { templatePath, dataPath }, {
  ctx: { cwd },
  critic,          // a RefineCritic (StubCritic ships here; real vision adapter is separate)
  maxRounds: 3,
})
```

## The plugin contract (`CanvakitPlugin<In>`)

Every output type implements the **same interface** — uniform I/O — differing
only in whether `render` wraps `exportCanvas` (declarative) or is a bespoke
pipeline (code):

| Member         | Purpose                                                              |
| -------------- | ------------------------------------------------------------------- |
| `type`         | registry dispatch key (`"cv"`, `"report"`, …)                       |
| `input`        | a **zod** schema — the plugin OWNS its I/O shape                    |
| `output`       | artifact format (`pdf` / `png` / `html` / `mp4`)                   |
| `render`       | `In → Artifact`. Declarative: `exportCanvas`. Code: your pipeline. |
| `preview?`     | `In → PNG` for the critique step (declarative: `previewOf`)        |
| `refine?`      | rubric + **editableScope** (allow-list) + bounded `apply`          |

`refine.editableScope` is the safety boundary: it names the only fields a
critic's edits may touch. The `cv` plugin, for instance, lets refine tune the
designkit / fonts / photo / density — **never** the résumé's data content.

Plugins are stored **type-erased** (`erasePlugin`) so one registry holds
plugins with different `In` types side by side, with zero `any`/`as` — soundness
comes from a per-plugin `parse()` + WeakMap identity recovery (see `types.ts`).

## The registry — pluggable sources (the extensibility seam)

`PluginSourceRegistry` mirrors `@canvakit/designkit`'s `DesignSourceRegistry`:
a `type` key dispatches across an ordered list of **sources**, first match wins.
The built-in source is a static list of first-party plugins; a host app layers
its own sources on top **without forking the engine**.

### Guild seam (runtime-defined plugin types)

A per-guild plugin type is just another `PluginSource`. Guilde can register a
source whose `resolve(type)` reads a **guild-scoped manifest** (a DB row or a
workspace file from the guild's agent pack) describing a declarative plugin —
template ref + data ref + input-schema shape + rubric + editableScope — builds a
`CanvakitPlugin` from it, and returns `erasePlugin(that)`:

```ts
const guildSource: PluginSource = {
  name: `guild:${guildId}`,
  async resolve(type) {
    const manifest = await loadGuildPluginManifest(guildId, type) // DB / pack file
    if (!manifest) return null                                    // never throw
    return erasePlugin(buildDeclarativePlugin(manifest))
  },
  async list() { return listGuildPluginTypes(guildId) },
}
registry.register(guildSource) // before builtin → shadows; after → fills gaps
```

No engine change is needed to add a type at runtime — the engine only
guarantees the seam. A guild author defines a new output type by shipping a
manifest in their pack; the source turns it into a plugin on resolve.

## Adding a new first-party type

Use the **`canvakit-plugin` skill** (`.claude/skills/canvakit-plugin/`), which
scaffolds a plugin package modelled on `@canvakit/plugin-cv`: package.json +
tsconfig/tsup/vitest, a `CanvakitPlugin` with a zod `input`, a rubric +
`editableScope`, a `register()` export, and hermetic tests plus a
`CANVAKIT_E2E`-gated real-render test.

## Critic

`refine` takes an injectable `RefineCritic`. `StubCritic` ships here (deterministic,
no LLM — for tests and offline loops). The real vision critic (screenshots →
LLM judgement against the rubric) lives in a separate module so importing this
package never pulls in an LLM client.

## License

[FSL-1.1-ALv2](./LICENSE), the Functional Source License with an Apache 2.0 future
license: free for any use except offering a competing product or service, and
each version becomes Apache-2.0 two years after its release. Copyright AGENTIK SAS.
