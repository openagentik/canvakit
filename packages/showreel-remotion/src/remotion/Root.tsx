import { Composition, registerRoot } from "remotion"

// No ".js" extension on these two — @remotion/bundler webpacks this entry
// directly (not through our own tsc/vite pipeline), and its resolver treats
// a literal ".js" suffix as the real filename rather than stripping it to
// try ".tsx"/".ts" (the TS-NodeNext convention used elsewhere in this repo).
import { ShowreelScene } from "./ShowreelScene"
import {
  SHOWREEL_SCENE_FPS,
  calculateShowreelSceneDuration,
  showreelSceneSchema,
} from "./ShowreelScene.schema"

/**
 * A dedicated, minimal Remotion entry for the showreel bridge — kept
 * separate from `@agstudio/remotion-videos`'s Root so this package stays
 * additive and never touches that project's compositions. `renderVideo`'s
 * `entryPoint` points render-core at this file instead of the default.
 */
export function ShowreelRemotionRoot() {
  return (
    <Composition
      id="ShowreelScene"
      component={ShowreelScene}
      schema={showreelSceneSchema}
      durationInFrames={SHOWREEL_SCENE_FPS}
      calculateMetadata={({ props }) => ({
        durationInFrames: calculateShowreelSceneDuration(props),
      })}
      fps={SHOWREEL_SCENE_FPS}
      width={1920}
      height={1080}
      defaultProps={{
        title: "Naia",
        subtitle: "",
        accent: "#5B8CFF",
        durationMs: 1000,
      }}
    />
  )
}

registerRoot(ShowreelRemotionRoot)
