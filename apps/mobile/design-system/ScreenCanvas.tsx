import { createContext, useContext, useMemo, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { groundRegions, pictureOpacity } from "./groundLegibility";
import {
  DEFAULT_EFFECT,
  isGroundPattern,
  type GroundEffect,
  type GroundPicture,
} from "./groundPrint";
import { pictureSource } from "./groundPictures";
import { PrintedGround, type PrintedGroundPalette } from "./PrintedGround";
import { themeAtmosphereOpacity } from "./themeAtmospheres";
import { hasActiveGroundPicture, picturePeak, type ThemeColors, type ThemeScheme } from "./tokens";
import { useTheme } from "./theme";

export { hasActiveGroundPicture };

/**
 * Tracks whether an ancestor full-window `ScreenCanvas` (`root`) already
 * paints the unbroken picture/shader layer from `y = 0` (behind the status bar
 * and any top demo/notice banner) to the bottom edge. Nested workbench canvases
 * (`veil="none"`) inherit that ground instead of mounting a duplicate GLView.
 */
const RootGroundContext = createContext(false);

export interface ScreenCanvasProps {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly picture?: GroundPicture;
  readonly effect?: GroundEffect;
  readonly customImageUri?: string | undefined;
  /**
   * Marks the single full-window ground at the root of the app shell so nested
   * workbench canvases reuse it rather than drawing a second layer below the
   * top status/banner strip.
   */
  readonly root?: boolean | undefined;
  /**
   * Controls whether ScreenCanvas paints its own reading veil over the picture:
   * - `"stage"` (default): applies a contrast-safe edge-to-edge reading veil.
   * - `"none"`: paints the unbroken full-window ground so regions (sidebar,
   *   stage, inspector, controls) each lay their own calibrated veil with zero
   *   seam and no double-dimming.
   */
  readonly veil?: "stage" | "none";
}

/**
 * The Octant canvas mirrors the desktop ground: a flat workspace colour under
 * one of the first-party pictures or patterns, a person's photo, or the plain
 * page, printed as it is or with an effect. It is drawn once and never moves.
 *
 * Text lies straight on it, so nothing here is drawn stronger than the inks
 * were chosen for (`groundLegibility.ts`): the shader calms what it draws, and
 * a picture shown as it is steps back by its own brightest spot.
 *
 * Accessibility:
 * - Increased contrast turns the background picture off completely so every
 *   surface keeps crisp opaque high-contrast inks and borders.
 * - Reduce Transparency deepens the reading veil and locks panels flat so text
 *   never competes with a busy background.
 */
export function ScreenCanvas(props: ScreenCanvasProps) {
  const { colors, increasedContrast, reduceTransparency, topTone } = useTheme();
  const hasRootGround = useContext(RootGroundContext);
  const picture = props.picture ?? "plain";
  const veilMode = props.veil ?? "stage";
  const active = hasActiveGroundPicture({
    picture,
    customImageUri: props.customImageUri,
    increasedContrast,
  });
  const inherited = props.root !== true && hasRootGround && veilMode === "none";
  // A landscape is drawn by the pages (`pageScenery.tsx`). Here is only what
  // stands over them, in the tone they begin in.
  const paint = !active ? topTone : inherited ? "transparent" : colors.canvas;

  return (
    <View
      style={[styles.root, { backgroundColor: paint }, props.style]}
      testID={props.testID ?? "mobile-screen-canvas"}
    >
      {active && !inherited ? (
        <>
          <Ground
            customImageUri={props.customImageUri}
            effect={props.effect ?? DEFAULT_EFFECT}
            picture={picture}
          />
          {veilMode === "stage" ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: reduceTransparency ? colors.stageVeilDense : colors.stageVeil },
              ]}
              testID="mobile-canvas-reading-veil"
            />
          ) : null}
        </>
      ) : null}
      {/* Always here, whatever `root` says: a provider that came and went
          with it would give the content a new parent and start it again. */}
      <RootGroundContext.Provider value={props.root === true || hasRootGround}>
        <View style={styles.content}>{props.children}</View>
      </RootGroundContext.Provider>
    </View>
  );
}

/** The picture or pattern itself, in the theme's colours and without a veil. */
export function Ground(props: {
  readonly picture: GroundPicture;
  readonly effect: GroundEffect;
  readonly customImageUri?: string | undefined;
  /** Draws in another theme than the one around it, for a preview of it. */
  readonly look?: { readonly colors: ThemeColors; readonly scheme: ThemeScheme };
}) {
  const theme = useTheme();
  const { colors, scheme } = props.look ?? theme;
  const { picture, customImageUri } = props;
  const palette = useMemo<PrintedGroundPalette>(
    () => ({ accent: colors.accent, regions: groundRegions(colors, scheme) }),
    [colors, scheme],
  );
  const source = useMemo(
    () =>
      picture !== "custom"
        ? pictureSource(picture, scheme)
        : customImageUri === undefined
          ? undefined
          : { uri: customImageUri },
    [customImageUri, picture, scheme],
  );
  const sourceOpacity = useMemo(() => {
    const safe = pictureOpacity(picturePeak(picture, scheme), palette.regions);
    return picture === "atmosphere" ? Math.min(safe, themeAtmosphereOpacity[scheme]) : safe;
  }, [palette, picture, scheme]);
  if (isGroundPattern(picture)) {
    return (
      <PrintedGround
        effect={props.effect}
        palette={palette}
        pattern={picture}
        testID={`mobile-canvas-picture-${picture}`}
      />
    );
  }
  if (source === undefined) return null;
  return (
    <PrintedGround
      effect={props.effect}
      palette={palette}
      source={source}
      sourceOpacity={sourceOpacity}
      testID={
        picture === "custom" ? "mobile-canvas-custom-image" : `mobile-canvas-picture-${picture}`
      }
    />
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: "hidden",
  },
  content: {
    flex: 1,
  },
});
