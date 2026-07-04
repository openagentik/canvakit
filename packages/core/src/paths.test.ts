import { describe, expect, it } from "vitest"
import { dirname, joinPath, normalizeSegments, stripLeadingSlashes } from "./paths.js"

describe("paths — stripLeadingSlashes", () => {
  it("strips a leading run of slashes, leaves the rest", () => {
    expect(stripLeadingSlashes("/a/b")).toBe("a/b")
    expect(stripLeadingSlashes("///a")).toBe("a")
    expect(stripLeadingSlashes("a/b")).toBe("a/b")
    expect(stripLeadingSlashes("")).toBe("")
  })
})

describe("paths — normalizeSegments", () => {
  it("drops empty / `.` segments", () => {
    expect(normalizeSegments("a//b/./c")).toBe("a/b/c")
  })
  it("`..` pops the previous concrete segment", () => {
    expect(normalizeSegments("a/b/../c")).toBe("a/c")
  })
  it("clamps `..` at the root (no escape)", () => {
    expect(normalizeSegments("../../a")).toBe("a")
    expect(normalizeSegments("a/../../b")).toBe("b")
  })
})

describe("paths — dirname", () => {
  it("returns the directory portion, root-relative", () => {
    expect(dirname("sections/a.html")).toBe("sections")
    expect(dirname("/sections/a.html")).toBe("sections")
    expect(dirname("a.html")).toBe("")
    expect(dirname("")).toBe("")
    expect(dirname(undefined)).toBe("")
    expect(dirname("a/b/c.html")).toBe("a/b")
  })
})

describe("paths — joinPath (the Fix-3 contract)", () => {
  it("resolves a bare child relative to baseDir", () => {
    expect(joinPath("sections", "b.html")).toBe("sections/b.html")
    expect(joinPath("", "widgets/x.html")).toBe("widgets/x.html")
  })
  it("a leading `/` child is fs-root-relative — baseDir ignored", () => {
    expect(joinPath("sections", "/root-thing.html")).toBe("root-thing.html")
    expect(joinPath("deep/nested", "/a/b.html")).toBe("a/b.html")
  })
  it("collapses `.` / `..` in the joined path", () => {
    expect(joinPath("sections", "./b.html")).toBe("sections/b.html")
    expect(joinPath("sections/sub", "../shared/y.html")).toBe(
      "sections/shared/y.html"
    )
    expect(joinPath("a/b", "../../c.html")).toBe("c.html")
  })
  it("keeps glob metacharacters intact (query include patterns)", () => {
    expect(joinPath("posts", "**/*.md")).toBe("posts/**/*.md")
    expect(joinPath("", "posts/**/*.md")).toBe("posts/**/*.md")
  })
})
