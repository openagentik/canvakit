/**
 * The five structured document primitives — the only vocabulary a
 * `template_document` may be authored with. Deliberately no "cover page" or
 * "footer" concept: a cover is just the first `section` (its fields are
 * `blank`s like Subject/Candidate Name), and a running footer is a
 * branding constant in the renderer, not authored input.
 *
 * Every fillable primitive also accepts an optional PRE-FILLED value so the
 * same template renders either as a blank worksheet (value absent — dotted
 * lines / empty boxes, for a student to complete by hand) or as a filled
 * document (value present — the agent's generated content set on the same
 * ruled layout). Filled rendering never changes the structure: a filled
 * `blank` still sits on its dotted lines, a checked box is still the same
 * box. `hint` is static by design and takes no value.
 */

import { z } from "zod"

export const blankFieldSchema = z.object({
  type: z.literal("blank"),
  id: z.string().optional(),
  label: z.string(),
  lines: z.number().int().positive().default(1),
  hint: z.string().optional(),
  value: z.string().optional(),
})

export const checkboxGroupFieldSchema = z.object({
  type: z.literal("checkbox_group"),
  id: z.string().optional(),
  label: z.string(),
  options: z.array(z.string()).min(1),
  allowOther: z.boolean().default(false),
  checked: z.array(z.string()).optional(),
})

export const tableFieldSchema = z.object({
  type: z.literal("table"),
  id: z.string().optional(),
  label: z.string().optional(),
  headers: z.array(z.string()).min(1),
  rows: z.number().int().positive(),
  values: z.array(z.array(z.string())).optional(),
})

export const hintFieldSchema = z.object({
  type: z.literal("hint"),
  id: z.string().optional(),
  text: z.string(),
})

export const imagePlaceholderFieldSchema = z.object({
  type: z.literal("image_placeholder"),
  id: z.string().optional(),
  label: z.string(),
  captionLabel: z.string().default("Caption"),
  descriptionLabel: z.string().optional(),
  src: z.string().url().optional(),
  caption: z.string().optional(),
  description: z.string().optional(),
})

export const fieldSchema = z.discriminatedUnion("type", [
  blankFieldSchema,
  checkboxGroupFieldSchema,
  tableFieldSchema,
  hintFieldSchema,
  imagePlaceholderFieldSchema,
])

export const sectionSchema = z.object({
  heading: z.string(),
  purpose: z.string().optional(),
  fields: z.array(fieldSchema),
})

export const templateDocumentInputSchema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  sections: z.array(sectionSchema).min(1),
  design: z.string().optional(),
  fontFamily: z.string().optional(),
  fontSize: z.string().optional(),
  pageMargin: z.string().optional(),
})

export type Field = z.infer<typeof fieldSchema>
export type Section = z.infer<typeof sectionSchema>
export type TemplateDocumentInput = z.infer<typeof templateDocumentInputSchema>

/** The fillable patch a caller may set on one field, keyed by its `id`. */
export const fieldValuePatchSchema = z.object({
  value: z.string().optional(),
  checked: z.array(z.string()).optional(),
  values: z.array(z.array(z.string())).optional(),
  caption: z.string().optional(),
  description: z.string().optional(),
})

export type FieldValuePatch = z.infer<typeof fieldValuePatchSchema>
