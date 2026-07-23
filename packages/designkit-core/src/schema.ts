/**
 * Zod schemas for the DESIGN.md frontmatter shape.
 *
 * Intentionally permissive: partial designs are a first-class use case
 * (an agent iterating on a draft, a human editing tokens one at a time).
 * Every section is optional, every value defaults to something sensible,
 * and unknown keys are preserved via `.loose()` so we don't eat
 * tokens the consumer added but we didn't anticipate.
 *
 * Reference: https://github.com/google-labs-code/design.md
 */

import { z } from "zod"

// Colors: flat map of hex / rgb / css-color strings. We don't validate
// the colour format — a DESIGN.md might reference a token (`{colors.x}`)
// at author time and get resolved later; the reference syntax is a
// valid string, so we accept anything.
export const colorsSchema = z.record(z.string(), z.string()).default({})

// A single typography rule — all fields optional so partial specs work.
const fontRuleSchema = z
  .object({
    family: z.string().optional(),
    size: z.string().optional(),
    weight: z.union([z.string(), z.number()]).optional(),
    lineHeight: z.union([z.string(), z.number()]).optional(),
    letterSpacing: z.string().optional(),
    textTransform: z.string().optional(),
  })
  .loose()

export type FontRule = z.infer<typeof fontRuleSchema>

// Typography: map of named slots (h1, h2, body, caption, …) → FontRule.
// We stay schema-agnostic about the slot names so designers can invent
// new ones (hero, kicker, label, …) without touching the parser.
export const typographySchema = z.record(z.string(), fontRuleSchema).default({})

// Spacing / rounded / shadows / z-index — scalar maps. Values are
// strings (`"16px"`, `"1rem"`, `"{spacing.md}"`) so token refs are OK.
const scalarMapSchema = z.record(z.string(), z.string()).default({})

// Components: each component is a map of token names → value (usually
// a reference like `{colors.primary}` or a literal like `"12px"`). We
// keep the nesting flexible — consumers decide how to flatten.
//
// Token values are coerced to strings: YAML lets the agent write
// `fontWeight: 400` (number) or `fontWeight: "400"` (string), and we
// don't want to fail validation on that. Same for booleans
// (`uppercase: true` → `"true"`). Anything that's not a primitive is
// passed through as-is and will fail validation downstream.
const componentTokenValueSchema = z.union([
  z.string(),
  z.number().transform(String),
  z.boolean().transform(String),
])
const componentSchema = z.record(z.string(), componentTokenValueSchema)

export const componentsSchema = z
  .record(z.string(), componentSchema)
  .default({})

/**
 * Full DESIGN.md frontmatter shape. Every section is optional — a
 * design with just `colors:` is valid, a design with just `name:` is
 * valid. Unknown top-level keys survive via `.loose()` so
 * future additions don't need parser changes.
 *
 * Google's canonical DESIGN.md (https://stitch.withgoogle.com/docs/design-md)
 * is prose-first with inline hex — no frontmatter schema. Our YAML is a
 * machine-readable superset that compiles back to Google-flavored prose
 * for Stitch compatibility. The fields below named after Google's
 * sections (`atmosphere`, `layout`, `notes`, `motion`, `breakpoints`)
 * are opt-in; skipping them leaves you with a schema that still reads
 * as a canonical agentik-studio kit.
 */
export const designFrontmatterSchema = z
  .object({
    // Identity
    name: z.string().optional(),
    description: z.string().optional(),
    /** Google spec: `**Project ID:** <id>` — carried as frontmatter here. */
    projectId: z.string().optional(),
    /**
     * Name of a parent kit to inherit from. The caller passes parent
     * sources via `parseDesign(source, { parents })`; the parser parses
     * the parent first, deep-merges its tokens, then overlays this
     * kit's tokens. Cycles raise DesignValidationError. The `extends`
     * field itself is stripped from the merged result.
     */
    extends: z.string().optional(),
    // Canonical token sections
    colors: colorsSchema,
    typography: typographySchema,
    spacing: scalarMapSchema,
    rounded: scalarMapSchema,
    shadows: scalarMapSchema,
    components: componentsSchema,
    // Google-spec extensions (all optional, all permissive)
    /** Animation/transition tokens — Google discusses these inline in components. */
    motion: scalarMapSchema,
    /** Responsive breakpoints — under "Layout Principles" in Google's prose. */
    breakpoints: scalarMapSchema,
    /** Shadow/z-axis tokens when you want the alias rather than `shadows`. */
    elevation: scalarMapSchema,
    /**
     * Short mood lede — maps to Google's "## 1. Visual Theme &
     * Atmosphere". Accepts string OR object — agents sometimes emit
     * structured nested forms here ({primary, accents, …}) and we
     * shouldn't reject the whole kit for a prose field that doesn't
     * affect rendering. Same for `layout` and `notes` below.
     */
    atmosphere: z.unknown().optional(),
    /** Grid / whitespace / responsive prose — "## 5. Layout Principles". */
    layout: z.unknown().optional(),
    /** LLM + author guidance — "## 6. Design System Notes for Stitch Generation". */
    notes: z.unknown().optional(),
  })
  .loose()

export type DesignFrontmatter = z.infer<typeof designFrontmatterSchema>

/**
 * What `parseDesign()` returns: the validated/resolved tokens (with
 * `{path.to.token}` references already substituted), the markdown
 * prose body, and the declared design name.
 */
export interface ParsedDesign {
  name: string | null
  tokens: DesignFrontmatter
  prose: string
}
