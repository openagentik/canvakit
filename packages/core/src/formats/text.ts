/**
 * Plain-text fallback — wrap raw content under `$text` so Mustache
 * references don't get double-HTML-escaped on every `{{name}}`, and so
 * templates can distinguish "no file" from "empty file".
 */

export interface TextDoc {
  $text: string
}

export function parseText(raw: string): TextDoc {
  return { $text: raw }
}
