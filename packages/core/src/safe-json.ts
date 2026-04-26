/**
 * `safeJsonForScriptEmbed` — serialize a context for safe embedding
 * inside `<script type="application/json">`.
 *
 * The hazard: a string value in the context could contain
 * `</script>` (via user content, frontmatter, or a tool result),
 * which the browser would see as a premature closing tag and parse
 * the rest as HTML. Escape every `<` to its JSON-string unicode form
 * (`<`) to neutralise the sequence — the JSON stays valid,
 * `JSON.parse` decodes it back to `<`, and the browser never sees
 * a raw `</script>`.
 *
 * Emits `"{}"` on cyclic / non-serializable contexts so templates
 * embedding `{{{_data}}}` never produce broken HTML.
 */

export function safeJsonForScriptEmbed(
  context: Record<string, unknown>
): string {
  try {
    return JSON.stringify(context).replace(/</g, "\\u003c")
  } catch {
    return "{}"
  }
}
