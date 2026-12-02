/**
 * Auth-store — persists the user's API key under
 * `~/.config/designkit/auth.json` (or `$XDG_CONFIG_HOME/designkit/`).
 *
 * Used by `designkit login` to write a key after the device-flow
 * callback, and by every other command to attach
 * `Authorization: Bearer dk_...` when a key is present.
 *
 * The file is mode 0600 because it stores a long-lived bearer token.
 *
 * Layout (single user — we don't multi-host yet):
 *   {
 *     "version": 1,
 *     "registry": "https://designkit.sh",
 *     "apiKey": "dk_...",
 *     "username": "...",   // optional — the server returns it on issue
 *     "savedAt": "2026-04-22T..."
 *   }
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export interface AuthRecord {
  version: 1
  registry: string
  apiKey: string
  username?: string
  savedAt: string
}

function configDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim()
  if (xdg) return join(xdg, "designkit")
  return join(homedir(), ".config", "designkit")
}

export function authPath(): string {
  return join(configDir(), "auth.json")
}

/** Read the auth record, or null when no key is stored / file is corrupt. */
export function readAuth(): AuthRecord | null {
  const file = authPath()
  if (!existsSync(file)) return null
  try {
    const raw = JSON.parse(readFileSync(file, "utf-8")) as Partial<AuthRecord>
    if (
      !raw ||
      typeof raw.apiKey !== "string" ||
      raw.apiKey.length === 0 ||
      raw.version !== 1
    ) {
      return null
    }
    return {
      version: 1,
      registry:
        typeof raw.registry === "string"
          ? raw.registry
          : "https://designkit.sh",
      apiKey: raw.apiKey,
      username: typeof raw.username === "string" ? raw.username : undefined,
      savedAt:
        typeof raw.savedAt === "string"
          ? raw.savedAt
          : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

export function writeAuth(
  record: Omit<AuthRecord, "version" | "savedAt">
): AuthRecord {
  const file = authPath()
  mkdirSync(dirname(file), { recursive: true })
  const full: AuthRecord = {
    version: 1,
    ...record,
    savedAt: new Date().toISOString(),
  }
  writeFileSync(file, JSON.stringify(full, null, 2) + "\n", "utf-8")
  // 0600 — long-lived bearer token; owner read/write only.
  try {
    chmodSync(file, 0o600)
  } catch {
    // chmod may fail on Windows / unusual filesystems — non-fatal.
  }
  return full
}

export function clearAuth(): boolean {
  const file = authPath()
  if (!existsSync(file)) return false
  unlinkSync(file)
  return true
}
