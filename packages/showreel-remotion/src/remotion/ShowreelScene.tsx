import { AbsoluteFill } from "remotion"

// No ".js" extension — this file is webpacked by @remotion/bundler, whose
// resolver doesn't do the TS-NodeNext ".js" → ".tsx" rewrite (see Root.tsx).
import type { ShowreelSceneProps } from "./ShowreelScene.schema"

/**
 * Minimal bridge composition — a title/subtitle card on an accent-colored
 * badge. Static across frames (a canvakit scene is static content); this
 * proves the Remotion pipeline can stand in for the HTML/still default
 * VisualRenderer, not that it's a real design system.
 */
export function ShowreelScene({ title, subtitle, accent }: ShowreelSceneProps) {
  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#0a0a0f",
        color: "#ffffff",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <div
        style={{
          padding: "2vw 4vw",
          borderRadius: 24,
          background: accent,
        }}
      >
        <h1 style={{ fontSize: "4vw", fontWeight: 700, margin: 0 }}>{title}</h1>
      </div>
      {subtitle ? (
        <p style={{ fontSize: "2vw", marginTop: "2vw", color: "#e6e6f0" }}>{subtitle}</p>
      ) : null}
    </AbsoluteFill>
  )
}
