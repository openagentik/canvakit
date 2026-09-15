/**
 * The five structured document primitives — the only vocabulary a
 * `template_document` may be authored with. Deliberately no "cover page" or
 * "footer" concept: a cover is just the first `section` (its fields are
 * `blank`s like Subject/Candidate Name), and a running footer is a
 * branding constant in the renderer, not authored input.
 */

import { z } from "zod"

export const blankFieldSchema = z.object({
  type: z.literal("blank"),
  id: z.string().optional(),
  label: z.string(),
  lines: z.number().int().positive().default(1),
  hint: z.string().optional(),
})

export const checkboxGroupFieldSchema = z.object({
  type: z.literal("checkbox_group"),
  id: z.string().optional(),
  label: z.string(),
  options: z.array(z.string()).min(1),
  allowOther: z.boolean().default(false),
})

export const tableFieldSchema = z.object({
  type: z.literal("table"),
  id: z.string().optional(),
  label: z.string().optional(),
  headers: z.array(z.string()).min(1),
  rows: z.number().int().positive(),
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
