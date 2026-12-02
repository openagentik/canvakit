import { readAuth } from "./auth-store.js"
import { DESIGNKIT_CLI_VERSION } from "./version.js"

/**
 * Registry client — fetches kit payloads from designkit.sh's
 * `/api/install/<source>/<id>` endpoint.
 *
 * The kit identifier the CLI accepts can take three shapes:
 *   - `heritage`              → dk preset
 *   - `getdesign/airbnb`      → curated community kit
 *   - `owner/repo[/path]`     → any GitHub repo with a DESIGN.md
 *
 * `parseKitId` normalises the user input into `{ source, id }` that
 * matches the API path layout. The resolver intentionally accepts
 * messy input (extra slashes, leading `@`, `gh:` prefix) so users
 * can paste whatever they have without thinking about the schema.
 */

export interface KitRef {
  source: "dk" | "getdesign" | "gh"
  /** Slash-joined id passed to the API after `/install/<source>/`. */
  id: string
}

export interface KitPayload {
  source: KitRef["source"]
  id: string
  name: string
  description: string | null
  version: string
  /** Raw DESIGN.md (frontmatter + prose). */
  designMd: string
  /** Wrapped SKILL.md ready to drop into a Claude/Cursor skills folder. */
  skillMd: string
  /** Flattened CSS variables, ready to import into a stylesheet. */
  tokensCss: string
  /** Google Font families the kit references (no-op if it uses system fonts). */
  fonts: string[]
}

const KNOWN_DK_SLUGS = new Set([
  "classic",
  "heritage",
  "modern-minimal",
  "bold-tech",
  "atelier",
  "neon-grid",
])

/**
 * Parse one of the accepted kit identifiers into a `{ source, id }` ref
 * the registry API understands. Throws with a usage hint if the shape
 * doesn't match — never returns a guess.
 */
export function parseKitId(raw: string): KitRef {
  const trimmed = raw
    .trim()
    .replace(/^@/, "")
    .replace(/\.git$/i, "")
  if (!trimmed) {
    throw new Error(
      "Empty kit identifier — pass e.g. `heritage` or `owner/repo`."
    )
  }

  // Explicit prefix wins. `gh:owner/repo` and `getdesign:slug` skip
  // the heuristic so users can disambiguate when an official slug
  // collides with a getdesign one.
  const colon = trimmed.indexOf(":")
  if (colon !== -1) {
    const prefix = trimmed.slice(0, colon)
    const rest = trimmed.slice(colon + 1)
    if (prefix === "dk") return { source: "dk", id: rest }
    if (prefix === "getdesign") return { source: "getdesign", id: rest }
    if (prefix === "gh" || prefix === "github")
      return { source: "gh", id: rest }
    throw new Error(
      `Unknown source prefix "${prefix}". Use one of: dk:, getdesign:, gh:`
    )
  }

  const slashCount = (trimmed.match(/\//g) ?? []).length

  // Bare slug → known dk preset wins, otherwise assume getdesign
  // (the bigger catalog) and let fetchKit retry across sources if
  // the first guess 404s. The old behaviour rejected any unknown
  // bare slug, which made `add stripe` fail when stripe lives in
  // the getdesign source — surprising for users who just want to
  // type the brand name.
  if (slashCount === 0) {
    if (KNOWN_DK_SLUGS.has(trimmed)) {
      return { source: "dk", id: trimmed }
    }
    return { source: "getdesign", id: trimmed }
  }

  // `getdesign/<slug>` → curated community.
  const [head, ...rest] = trimmed.split("/")
  if (head === "getdesign") {
    return { source: "getdesign", id: rest.join("/") }
  }

  // Otherwise treat as `owner/repo[/path]` GitHub ref.
  return { source: "gh", id: trimmed }
}

const DEFAULT_REGISTRY = "https://designkit.sh"

/** Resolve the registry origin (env override → default). */
export function registryOrigin(): string {
  const fromEnv = process.env.DESIGNKIT_REGISTRY?.trim()
  if (fromEnv && /^https?:\/\//.test(fromEnv)) {
    return fromEnv.replace(/\/+$/, "")
  }
  return DEFAULT_REGISTRY
}

/**
 * Standard headers for every registry request.
 *
 * `Authorization: Bearer dk_…` is attached automatically when the
 * user has run `designkit login`. Anonymous requests still work for
 * public reads — the registry's middleware treats missing tokens as
 * unauthenticated, not as an error.
 */
export function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": `designkit-cli/${DESIGNKIT_CLI_VERSION}`,
  }
  const auth = readAuth()
  if (auth?.apiKey) headers.Authorization = `Bearer ${auth.apiKey}`
  return headers
}

/**
 * Fetch a kit's full payload from the registry. Throws with a
 * human-readable error including the resolved URL when the request
 * fails — the network is the most common failure surface here, so
 * the error needs to make the cause obvious.
 *
 * The response is validated structurally before return: every string
 * field that the CLI later writes to disk must be a non-empty string,
 * and `fonts` must be an array. Trusting the server blindly would let
 * a partial payload produce files containing the literal "undefined".
 */
export async function fetchKit(ref: KitRef): Promise<KitPayload> {
  // Bare-id refs (no slash in id) can live in either `dk` or
  // `getdesign`. parseKitId picks one based on KNOWN_DK_SLUGS, but
  // that list can drift behind the server (new presets added but
  // CLI not republished). On 404 we transparently retry the OTHER
  // source so users typing `designkit add stripe` always get a hit
  // when the slug exists anywhere.
  try {
    return await fetchKitDirect(ref)
  } catch (err) {
    const isNotFound = err instanceof Error && err.message.includes("HTTP 404")
    const isFlippable =
      isNotFound &&
      !ref.id.includes("/") &&
      (ref.source === "dk" || ref.source === "getdesign")
    if (!isFlippable) throw err
    const flipped: KitRef = {
      source: ref.source === "dk" ? "getdesign" : "dk",
      id: ref.id,
    }
    try {
      return await fetchKitDirect(flipped)
    } catch {
      // Re-throw the ORIGINAL error so the user sees the source
      // they actually asked for, not the silent retry.
      throw err
    }
  }
}

async function fetchKitDirect(ref: KitRef): Promise<KitPayload> {
  const url = `${registryOrigin()}/api/install/${ref.source}/${encodeURIComponent(
    ref.id
  )}`

  let res: Response
  try {
    res = await fetch(url, {
      headers: authHeaders(),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (err) {
    throw new Error(
      `Couldn't reach the registry at ${url}: ${
        err instanceof Error ? err.message : String(err)
      }. Try setting DESIGNKIT_REGISTRY=http://localhost:3170 if you're running it locally.`
    )
  }

  if (!res.ok) {
    let body = ""
    try {
      body = (await res.text()).slice(0, 200)
    } catch {
      // ignore — error is already specific enough
    }
    throw new Error(
      `Registry returned HTTP ${res.status} for ${url}${body ? ` — ${body}` : ""}`
    )
  }

  let raw: unknown
  try {
    raw = await res.json()
  } catch (err) {
    throw new Error(
      `Registry returned non-JSON for ${url}: ${
        err instanceof Error ? err.message : String(err)
      }`
    )
  }

  return parseKitPayload(raw, url)
}

/** Narrow `unknown` into a validated `KitPayload` or throw a
 *  specific error naming the offending field. Purely a boundary
 *  check — no coercion, no defaults for the required strings (an
 *  empty `tokensCss` would silently write "" to disk, which we
 *  don't want). `fonts` does default to `[]` since "no Google
 *  fonts" is a legitimate kit shape. */
function parseKitPayload(raw: unknown, url: string): KitPayload {
  if (!raw || typeof raw !== "object") {
    throw new Error(`Registry response was not a JSON object (from ${url}).`)
  }
  const obj = raw as Record<string, unknown>
  if (typeof obj.error === "string" && obj.error.length > 0) {
    throw new Error(obj.error)
  }

  const requireString = (field: keyof KitPayload): string => {
    const value = obj[field as string]
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(
        `Registry response missing or empty \`${String(field)}\` (from ${url}).`
      )
    }
    return value
  }

  const source = obj.source
  if (source !== "dk" && source !== "getdesign" && source !== "gh") {
    throw new Error(
      `Registry response has unknown \`source\` ${JSON.stringify(source)} (from ${url}).`
    )
  }

  const rawFonts = obj.fonts
  const fonts =
    rawFonts === undefined || rawFonts === null
      ? []
      : Array.isArray(rawFonts) && rawFonts.every(f => typeof f === "string")
        ? (rawFonts as string[])
        : null
  if (fonts === null) {
    throw new Error(
      `Registry response \`fonts\` must be an array of strings (from ${url}).`
    )
  }

  const description =
    obj.description === null || obj.description === undefined
      ? null
      : typeof obj.description === "string"
        ? obj.description
        : null

  return {
    source,
    id: requireString("id"),
    name: requireString("name"),
    description,
    version: requireString("version"),
    designMd: requireString("designMd"),
    skillMd: requireString("skillMd"),
    tokensCss: requireString("tokensCss"),
    fonts,
  }
}
