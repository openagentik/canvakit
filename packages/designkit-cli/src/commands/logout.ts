/**
 * `designkit logout` — clears the locally stored API key.
 *
 * Server-side, the API key remains valid until the user revokes it
 * from /account/api-keys (we can't revoke it without authenticating
 * to the API first, which is intentionally circular).
 */

import chalk from "chalk"
import { authPath, clearAuth, readAuth } from "../auth-store.js"

export function logoutCommand(): number {
  const current = readAuth()
  if (!current) {
    console.log(chalk.dim("›"), "No credentials stored — nothing to do.")
    return 0
  }
  clearAuth()
  console.log(chalk.green("✓"), `Removed credentials from ${authPath()}.`)
  console.log(
    chalk.dim(
      "  The API key itself is still valid on the server — revoke it from "
    ) +
      chalk.cyan("/account/api-keys") +
      chalk.dim(" if needed.")
  )
  return 0
}
