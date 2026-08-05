/**
 * htmlToEmail — the email-safe HTML projection. designkit / tailwind-bridge
 * inject `<style>` blocks, which Gmail / Outlook strip; juice inlines those
 * rules onto the elements they match (and drops the now-redundant `<style>`
 * tags) so the styling survives an email client.
 */

import juice from "juice"

export function htmlToEmail(html: string): string {
  return juice(html, { removeStyleTags: true, preserveImportant: true })
}
