import { afterEach, describe, expect, it } from "vitest"
import { parseDesign } from "@designkit-sh/core"
import {
  _clearToolRegistry,
  render,
  type FilesystemEntry,
  type FilesystemLike,
} from "@canvakit/core"
import {
  DesignSourceRegistry,
  designkitExtension,
  loadActiveDesign,
  tailwindBridgeExtension,
  type DesignArtifact,
  type FamilyRequest,
  type FetchFontFaces,
} from "./index.js"

afterEach(() => _clearToolRegistry())

/**
 * Registry whose one scheme (`test:`) returns a caller-supplied artifact
 * verbatim — lets font tests drive `artifact.fonts[]` (which the built-in
 * resolvers never populate) through the extension.
 */
function fontRegistry(artifact: DesignArtifact): DesignSourceRegistry {
  const reg = new DesignSourceRegistry()
  reg.register({ scheme: "test", resolve: async () => artifact })
  return reg
}

const FONT_TOKENS: DesignArtifact["tokens"] = parseDesign(`---
name: Fonts
colors:
  primary: "#111111"
typography:
  h1:
    family: Fraunces
---
# Fonts
`).tokens

function memoryFs(files: Record<string, string>): FilesystemLike {
  const has = (p: string) =>
    Object.prototype.hasOwnProperty.call(files, p.replace(/^\/+/, ""))
  const normalize = (p: string) => p.replace(/^\/+/, "")
  return {
    async readFile(path) {
      const key = normalize(path)
      if (!has(path)) throw new Error(`ENOENT: ${key}`)
      return files[key]!
    },
    async exists(path) {
      return has(path)
    },
    async writeFile() {},
    async readdir(path): Promise<FilesystemEntry[]> {
      const root = normalize(path)
      const prefix = root === "" ? "" : `${root}/`
      return Object.keys(files)
        .filter(p => p.startsWith(prefix))
        .map(p => ({ name: p.slice(prefix.length), type: "file" as const }))
    },
  }
}

const MINIMAL_DESIGN = `---
name: Test
version: alpha
colors:
  primary: "#111111"
  accent: "#a7f070"
typography:
  h1:
    fontFamily: Inter
    fontSize: 48px
    fontWeight: 700
---
# Test brand
`

describe("loadActiveDesign — workspace resolution", () => {
  it("follows _design/active.txt pointer to _design/<slug>.md", async () => {
    const fs = memoryFs({
      "_design/active.txt": "brand",
      "_design/brand.md": MINIMAL_DESIGN,
    })
    const artifact = await loadActiveDesign(fs)
    expect(artifact?.tokens?.colors?.primary).toBe("#111111")
    expect(artifact?.tokens?.typography?.h1?.fontFamily).toBe("Inter")
  })

  it("falls back to root DESIGN.md when no active pointer", async () => {
    const fs = memoryFs({ "DESIGN.md": MINIMAL_DESIGN })
    const artifact = await loadActiveDesign(fs)
    expect(artifact?.tokens?.colors?.accent).toBe("#a7f070")
  })

  it("returns null when workspace has no design AND no hint", async () => {
    const fs = memoryFs({ "some-other.txt": "hi" })
    expect(await loadActiveDesign(fs)).toBeNull()
  })

  it("falls back to root when pointer points at missing file", async () => {
    const fs = memoryFs({
      "_design/active.txt": "ghost",
      "DESIGN.md": MINIMAL_DESIGN,
    })
    const artifact = await loadActiveDesign(fs)
    expect(artifact?.tokens?.colors?.primary).toBe("#111111")
  })
})

describe("loadActiveDesign — frontmatter hint resolution", () => {
  it("resolves `dk:<preset>` to a built-in designkit preset", async () => {
    const fs = memoryFs({})
    const artifact = await loadActiveDesign(fs, { hint: "dk:heritage" })
    expect(artifact?.tokens?.colors).toBeDefined()
    expect(artifact?.tokens?.name).toBe("Heritage")
  })

  it("resolves a relative .md path via the filesystem", async () => {
    const fs = memoryFs({
      "design/brand.md": MINIMAL_DESIGN,
    })
    const artifact = await loadActiveDesign(fs, { hint: "design/brand.md" })
    expect(artifact?.tokens?.colors?.primary).toBe("#111111")
  })

  it("workspace file wins over hint (operator > author)", async () => {
    const fs = memoryFs({
      "DESIGN.md": MINIMAL_DESIGN, // operator-owned workspace design
    })
    const artifact = await loadActiveDesign(fs, { hint: "dk:atelier" })
    // The workspace file wins; we should see the minimal design name,
    // not the Atelier preset name.
    expect(artifact?.tokens?.name).toBe("Test")
  })

  it("returns null for unknown dk:<preset>", async () => {
    const fs = memoryFs({})
    expect(await loadActiveDesign(fs, { hint: "dk:made-up" })).toBeNull()
  })

  it("returns null for unrecognised hint shape", async () => {
    const fs = memoryFs({})
    expect(await loadActiveDesign(fs, { hint: "gibberish" })).toBeNull()
  })
})

describe("loadActiveDesign — force overrides (new)", () => {
  it("overrideDesign beats workspace selection", async () => {
    const fs = memoryFs({
      "_design/active.txt": "brand",
      "_design/brand.md": MINIMAL_DESIGN,
    })
    // Workspace has Test active; override forces Heritage.
    const artifact = await loadActiveDesign(fs, {
      overrideDesign: "dk:heritage",
    })
    expect(artifact?.tokens?.name).toBe("Heritage")
  })

  it("forceDesign beats workspace selection (template-author force)", async () => {
    const fs = memoryFs({ "DESIGN.md": MINIMAL_DESIGN })
    const artifact = await loadActiveDesign(fs, {
      forceDesign: "dk:heritage",
    })
    expect(artifact?.tokens?.name).toBe("Heritage")
  })

  it("overrideDesign beats forceDesign (caller > author)", async () => {
    const fs = memoryFs({})
    const artifact = await loadActiveDesign(fs, {
      overrideDesign: "dk:atelier",
      forceDesign: "dk:heritage",
    })
    expect(artifact?.tokens?.name).toBe("Atelier")
  })

  it("falls through when overrideDesign fails to resolve", async () => {
    const fs = memoryFs({ "DESIGN.md": MINIMAL_DESIGN })
    const artifact = await loadActiveDesign(fs, {
      overrideDesign: "dk:nonexistent",
    })
    expect(artifact?.tokens?.name).toBe("Test")
  })

  it("kit:<slug> resolves via _design/<slug>.md", async () => {
    const fs = memoryFs({
      "_design/foo.md": MINIMAL_DESIGN,
    })
    const artifact = await loadActiveDesign(fs, { hint: "kit:foo" })
    expect(artifact?.tokens?.name).toBe("Test")
  })

  it("ws:<path> resolves via workspace fs", async () => {
    const fs = memoryFs({ "custom/place.md": MINIMAL_DESIGN })
    const artifact = await loadActiveDesign(fs, {
      hint: "ws:custom/place.md",
    })
    expect(artifact?.tokens?.name).toBe("Test")
  })
})

describe("designkitExtension + render integration", () => {
  it("attaches $design and appends :root CSS vars", async () => {
    const fs = memoryFs({
      "_design/active.txt": "brand",
      "_design/brand.md": MINIMAL_DESIGN,
    })
    const template = `---
template: true
---
<h1 style="color: var(--color-primary)">{{$design.colors.primary}}</h1>
`
    const result = await render({
      template,
      filesystem: fs,
      extensions: [designkitExtension()],
    })
    // CSS vars block appended (fragment has no <head>, so it prepends).
    expect(result.body).toMatch(
      /<style data-design-kit="root">[\s\S]*--color-primary:\s*#111111[\s\S]*<\/style>/
    )
    expect(result.body).toContain(
      '<h1 style="color: var(--color-primary)">#111111</h1>'
    )
  })

  it("skipStylePrepend keeps $design but suppresses the CSS block", async () => {
    const fs = memoryFs({ "DESIGN.md": MINIMAL_DESIGN })
    const template = `---
template: true
---
<p>{{$design.colors.primary}}</p>
`
    const result = await render({
      template,
      filesystem: fs,
      extensions: [designkitExtension({ skipStylePrepend: true })],
    })
    expect(result.body).not.toContain("data-design-kit")
    expect(result.body).toContain("<p>#111111</p>")
  })

  it("renders cleanly when no design is active — $design is null", async () => {
    const fs = memoryFs({})
    const template = `---
template: true
---
{{#$design}}<style>themed</style>{{/$design}}<p>ok</p>
`
    const result = await render({
      template,
      filesystem: fs,
      extensions: [designkitExtension()],
    })
    expect(result.body).not.toContain("themed")
    expect(result.body).toContain("<p>ok</p>")
    expect(result.body).not.toContain("data-design-kit")
  })

  it("injects the bridge <style> just before </head> when a doc shell is present", async () => {
    const fs = memoryFs({
      "_design/active.txt": "brand",
      "_design/brand.md": MINIMAL_DESIGN,
    })
    const template = `---
template: true
---
<!doctype html>
<html>
  <head>
    <style>:root { --color-primary: #override }</style>
  </head>
  <body><p>hello</p></body>
</html>
`
    const result = await render({
      template,
      filesystem: fs,
      extensions: [designkitExtension()],
    })
    const override = result.body.indexOf("#override")
    const injected = result.body.indexOf('data-design-kit="root"')
    const closeHead = result.body.indexOf("</head>")
    const closeHtml = result.body.indexOf("</html>")
    // Injected AFTER the template's own <head> style (wins cascade) but
    // still INSIDE <head> — never after </html>.
    expect(injected).toBeGreaterThan(override)
    expect(injected).toBeLessThan(closeHead)
    expect(injected).toBeLessThan(closeHtml)
  })

  it("prepends the bridge <style> for a bare fragment with no <head>", async () => {
    const fs = memoryFs({
      "_design/active.txt": "brand",
      "_design/brand.md": MINIMAL_DESIGN,
    })
    const template = `---
template: true
---
<p>hello</p>
`
    const result = await render({
      template,
      filesystem: fs,
      extensions: [designkitExtension()],
    })
    const injected = result.body.indexOf('data-design-kit="root"')
    const paragraph = result.body.indexOf("<p>hello</p>")
    expect(injected).toBeGreaterThanOrEqual(0)
    expect(injected).toBeLessThan(paragraph)
  })

  it("uses frontmatter `design:` hint when no workspace design present", async () => {
    const fs = memoryFs({})
    const template = `---
template: true
design: dk:heritage
---
<p data-brand="{{$design.name}}">hi</p>
`
    const result = await render({
      template,
      filesystem: fs,
      extensions: [designkitExtension()],
    })
    expect(result.body).toContain('data-brand="Heritage"')
    expect(result.body).toMatch(/<style data-design-kit="root">/)
  })
})

describe("designkitExtension — font modes", () => {
  const template = `---
template: true
design: test:x
---
<p>ok</p>
`

  it("defaults to link mode — emits Google Fonts <link>, no @font-face", async () => {
    const registry = fontRegistry({ tokens: FONT_TOKENS })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry })],
    })
    // Auto-detected from typography (no explicit fonts[]): family Fraunces.
    expect(result.body).toContain('data-design-kit="fonts"')
    expect(result.body).toContain("family=Fraunces")
    expect(result.body).not.toContain("@font-face")
  })

  it("link mode honours per-face weights from artifact.fonts[]", async () => {
    const registry = fontRegistry({
      tokens: FONT_TOKENS,
      fonts: [
        { family: "Fraunces", weights: [900, 400] },
        { family: "Fraunces", weights: [400, 600] },
      ],
    })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry, fonts: "link" })],
    })
    // Union of weights across faces, sorted ascending, deduped.
    expect(result.body).toContain("family=Fraunces:wght@400;600;900")
  })

  it("link mode falls back to the default weight axis when none declared", async () => {
    const registry = fontRegistry({
      tokens: FONT_TOKENS,
      fonts: [{ family: "Fraunces" }],
    })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry, fonts: "link" })],
    })
    expect(result.body).toContain("family=Fraunces:wght@400;500;600;700")
  })

  it("none mode emits neither <link> nor @font-face", async () => {
    const registry = fontRegistry({
      tokens: FONT_TOKENS,
      fonts: [{ family: "Fraunces", weights: [400], href: "fonts/f.woff2" }],
    })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry, fonts: "none" })],
    })
    expect(result.body).not.toContain('data-design-kit="fonts"')
    expect(result.body).not.toContain("@font-face")
    // The :root vars are still emitted.
    expect(result.body).toContain('data-design-kit="root"')
  })

  it("embed mode inlines @font-face with a base64 data: src from a fs read", async () => {
    // Font bytes "ABC" → base64 "QUJD".
    const registry = fontRegistry({
      tokens: FONT_TOKENS,
      fonts: [
        { family: "Fraunces", weights: [400, 700], href: "fonts/f.woff2" },
      ],
    })
    const result = await render({
      template,
      filesystem: memoryFs({ "fonts/f.woff2": "ABC" }),
      extensions: [designkitExtension({ registry, fonts: "embed" })],
    })
    expect(result.body).toContain("@font-face")
    expect(result.body).toContain("font-family: 'Fraunces'")
    expect(result.body).toContain(
      "src: url(data:font/woff2;base64,QUJD) format('woff2')"
    )
    // One @font-face per weight.
    expect(result.body).toContain("font-weight: 400")
    expect(result.body).toContain("font-weight: 700")
    // No Google Fonts <link> in embed mode — a file-backed family is always
    // inlined from the filesystem, never fetched/linked.
    expect(result.body).not.toContain('data-design-kit="fonts"')
  })

  it("embed mode uses a data: href verbatim", async () => {
    const registry = fontRegistry({
      tokens: FONT_TOKENS,
      fonts: [
        {
          family: "Fraunces",
          weights: [400],
          href: "data:font/woff2;base64,ZZZ",
        },
      ],
    })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry, fonts: "embed" })],
    })
    expect(result.body).toContain("src: url(data:font/woff2;base64,ZZZ);")
  })

  it("embed mode warns once and skips a face whose file cannot be read (never throws)", async () => {
    const registry = fontRegistry({
      tokens: FONT_TOKENS,
      fonts: [
        { family: "Fraunces", weights: [400], href: "fonts/missing.woff2" },
      ],
    })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry, fonts: "embed" })],
    })
    // Render still succeeds; the skipped face leaves no @font-face.
    expect(result.body).toContain("<p>ok</p>")
    expect(result.body).not.toContain("@font-face")
    expect(result.body).toContain('data-design-kit="root"')
  })
})

describe("tailwindBridgeExtension — head injection", () => {
  it("cdn mode injects the script into <head>, not after </html>", async () => {
    const template = `---
template: true
---
<!doctype html>
<html>
  <head><title>t</title></head>
  <body><div class="bg-primary">x</div></body>
</html>
`
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [tailwindBridgeExtension({ mode: "cdn" })],
    })
    const script = result.body.indexOf("cdn.tailwindcss.com")
    const closeHead = result.body.indexOf("</head>")
    const closeHtml = result.body.indexOf("</html>")
    expect(script).toBeGreaterThanOrEqual(0)
    expect(script).toBeLessThan(closeHead)
    expect(script).toBeLessThan(closeHtml)
  })

  it("cdn mode appends for a bare fragment with no doc shell", async () => {
    const template = `---
template: true
---
<div class="bg-primary">x</div>
`
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [tailwindBridgeExtension({ mode: "cdn" })],
    })
    const div = result.body.indexOf('<div class="bg-primary">')
    const script = result.body.indexOf("cdn.tailwindcss.com")
    expect(script).toBeGreaterThan(div)
  })
})

describe("designkitExtension — Bug B: declared-family-only kit loads in embed mode", () => {
  const template = `---
template: true
design: test:x
---
<p>ok</p>
`

  it("embed mode emits a Google Fonts <link> for a kit that declares families but ships no fonts[]", async () => {
    // No `fonts[]` on the artifact — families are declared only via
    // typography tokens, matching a kit that ships no embeddable font
    // files. Pre-fix, embed mode's font-link branch was gated on
    // `fontMode === "link"`, so this kit loaded no fonts at all in the
    // cv plugin's default `embed` mode.
    const registry = fontRegistry({ tokens: FONT_TOKENS })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry, fonts: "embed" })],
    })
    expect(result.body).toContain('data-design-kit="fonts"')
    expect(result.body).toContain("family=Fraunces")
    expect(result.body).not.toContain("@font-face")
  })

  it("none mode still emits no <link>, even for a declared-only kit", async () => {
    const registry = fontRegistry({ tokens: FONT_TOKENS })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry, fonts: "none" })],
    })
    expect(result.body).not.toContain('data-design-kit="fonts"')
    expect(result.body).not.toContain("@font-face")
  })
})

describe("designkitExtension — Bug A: template-relative design: ref resolution", () => {
  it("resolves a co-located scheme-less design: ref relative to the template dir, not the fs root", async () => {
    const fs = memoryFs({
      "templates/cv/atelier.md": MINIMAL_DESIGN,
    })
    const template = `---
template: true
design: atelier.md
---
<p data-color="{{$design.colors.primary}}">hi</p>
`
    const result = await render({
      template,
      templatePath: "templates/cv/cv-onepage.canvakit.html",
      filesystem: fs,
      extensions: [designkitExtension()],
    })
    // Pre-fix behaviour: the bare ref "atelier.md" resolved against the fs
    // root regardless of templatePath — "atelier.md" doesn't exist there
    // (only "templates/cv/atelier.md" does), so `loadActiveDesign` returned
    // null and the render was un-themed (`data-color=""`, no injected
    // <style data-design-kit="root">). The fix re-bases the ref onto the
    // template's own directory before resolving, so it's found and applied
    // even though nothing at the fs root (a stand-in for "a different CWD
    // than the template dir") references it.
    expect(result.body).toContain('data-color="#111111"')
    expect(result.body).toMatch(/<style data-design-kit="root">/)
  })
})

describe("designkitExtension — Bug B v2: injectable font-fetcher (self-contained embed)", () => {
  const template = `---
template: true
design: test:x
---
<p>ok</p>
`

  it("embed mode inlines fetched base64 @font-face for a declared-only family when a fetcher is injected — no <link>", async () => {
    const registry = fontRegistry({ tokens: FONT_TOKENS }) // no fonts[] — declared-only
    let capturedRequests: FamilyRequest[] | null = null
    const fetchFontFaces: FetchFontFaces = async requests => {
      capturedRequests = requests
      return requests.flatMap(r =>
        r.weights.map(weight => ({
          family: r.family,
          weight,
          format: "woff2",
          base64: "RkFLRQ==", // "FAKE"
        }))
      )
    }
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [
        designkitExtension({ registry, fonts: "embed", fetchFontFaces }),
      ],
    })
    expect(capturedRequests).toEqual([
      { family: "Fraunces", weights: [400, 500, 600, 700] },
    ])
    expect(result.body).toContain("@font-face")
    expect(result.body).toContain("font-family: 'Fraunces'")
    expect(result.body).toContain(
      "src: url(data:font/woff2;base64,RkFLRQ==) format('woff2')"
    )
    expect(result.body).not.toContain('data-design-kit="fonts"')
  })

  it("embed mode falls back to a Google-Fonts <link> when no fetcher is injected for a declared-only family", async () => {
    const registry = fontRegistry({ tokens: FONT_TOKENS })
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [designkitExtension({ registry, fonts: "embed" })],
    })
    expect(result.body).toContain('data-design-kit="fonts"')
    expect(result.body).toContain("family=Fraunces")
    expect(result.body).not.toContain("@font-face")
  })

  it("embed mode falls back to a Google-Fonts <link> when the injected fetcher returns null (simulated failure), and never throws", async () => {
    const registry = fontRegistry({ tokens: FONT_TOKENS })
    const fetchFontFaces: FetchFontFaces = async () => null
    const result = await render({
      template,
      filesystem: memoryFs({}),
      extensions: [
        designkitExtension({ registry, fonts: "embed", fetchFontFaces }),
      ],
    })
    expect(result.body).toContain('data-design-kit="fonts"')
    expect(result.body).toContain("family=Fraunces")
    expect(result.body).not.toContain("@font-face")
  })

  it("never calls the fetcher for a file-backed kit — that family stays fs-embedded even when a fetcher is injected", async () => {
    const registry = fontRegistry({
      tokens: FONT_TOKENS,
      fonts: [{ family: "Fraunces", weights: [400], href: "fonts/f.woff2" }],
    })
    const fetchFontFaces: FetchFontFaces = async () => {
      throw new Error("must not be called for a file-backed family")
    }
    const result = await render({
      template,
      filesystem: memoryFs({ "fonts/f.woff2": "ABC" }),
      extensions: [
        designkitExtension({ registry, fonts: "embed", fetchFontFaces }),
      ],
    })
    expect(result.body).toContain("@font-face")
    expect(result.body).not.toContain('data-design-kit="fonts"')
  })
})

describe("designkitExtension — Bug B XOR fix: resolveFamilyRequests unions declared + file-backed", () => {
  it("a partial fonts[] kit surfaces BOTH the file-backed family (inlined) and a declared-only family (linked)", async () => {
    const twoFamilyTokens: DesignArtifact["tokens"] = parseDesign(`---
name: TwoFamily
colors:
  primary: "#111111"
typography:
  h1:
    family: Fraunces
  body:
    family: Inter
---
# Two families
`).tokens
    const registry = fontRegistry({
      tokens: twoFamilyTokens,
      fonts: [{ family: "Fraunces", weights: [400], href: "fonts/f.woff2" }],
    })
    const template = `---
template: true
design: test:x
---
<p>ok</p>
`
    const result = await render({
      template,
      filesystem: memoryFs({ "fonts/f.woff2": "ABC" }),
      extensions: [designkitExtension({ registry, fonts: "embed" })],
    })
    // Fraunces: file-backed → inlined @font-face (pre-fix: this alone was
    // the only family ever considered, since resolveFamilyRequests
    // returned early on a non-empty fonts[]).
    expect(result.body).toContain("font-family: 'Fraunces'")
    // Inter: declared-only, no fetcher injected → falls back to a <link>
    // scoped to just Inter (pre-fix: silently dropped everywhere).
    expect(result.body).toContain('data-design-kit="fonts"')
    expect(result.body).toContain("family=Inter")
    expect(result.body).not.toContain("family=Fraunces")
  })
})
