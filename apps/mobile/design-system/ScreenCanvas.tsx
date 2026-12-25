import { createContext, useContext, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import {
  DEFAULT_EFFECT,
  isGroundPattern,
  type GroundEffect,
  type GroundPicture,
} from "./groundPrint";
import { pictureSource } from "./groundPictures";
import { PrintedGround, type PrintedGroundPalette } from "./PrintedGround";
import { themeAtmosphereOpacity } from "./themeAtmospheres";
import { hasActiveGroundPicture } from "./tokens";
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
 * one of the first-party pictures, a person's photo, or the plain page, printed
 * as it is, pixelated or dithered. It is drawn once and never moves.
 *
 * Accessibility:
 * - Increased contrast turns the background picture off completely so every
 *   surface keeps crisp opaque high-contrast inks and borders.
 * - Reduce Transparency deepens the reading veil and locks panels flat so text
 *   never competes with a busy background.
 */
// A pixelated, dithered, or ASCII print carries high-frequency edges, so it
// steps back slightly to keep text effortlessly readable across every surface.
const PRINTED_PICTURE_OPACITY = 0.78;

export function ScreenCanvas(props: ScreenCanvasProps) {
  const { colors, scheme, increasedContrast, reduceTransparency } = useTheme();
  const hasRootGround = useContext(RootGroundContext);
  const picture = props.picture ?? "plain";
  const effect = props.effect ?? DEFAULT_EFFECT;
  const veilMode = props.veil ?? "stage";
  const active = hasActiveGroundPicture({
    picture,
    customImageUri: props.customImageUri,
    increasedContrast,
  });
  const inheritRootGround = props.root !== true && hasRootGround && veilMode === "none";
  const customSource =
    !inheritRootGround && active && picture === "custom" && props.customImageUri !== undefined
      ? { uri: props.customImageUri }
      : undefined;
  const proceduralPattern =
    !inheritRootGround && active && isGroundPattern(picture) ? picture : undefined;
  const bundledSource = !inheritRootGround && active ? pictureSource(picture, scheme) : undefined;
  const groundPalette: PrintedGroundPalette = {
    base: colors.canvas,
    accent: colors.accent,
    secondary: colors.sidebar,
    dark: scheme === "dark",
  };
  const atmosphereOpacity = themeAtmosphereOpacity[scheme];
  const stageVeil = reduceTransparency ? colors.stageVeilDense : colors.stageVeil;
  const content = <View style={styles.content}>{props.children}</View>;

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: inheritRootGround && active ? "transparent" : colors.canvas },
        props.style,
      ]}
      testID={props.testID ?? "mobile-screen-canvas"}
    >
      {customSource !== undefined ? (
        <>
          <View
            style={[
              styles.customPicture,
              effect.kind === "none" ? null : { opacity: PRINTED_PICTURE_OPACITY },
            ]}
          >
            <PrintedGround
              effect={effect}
              palette={groundPalette}
              source={customSource}
              testID="mobile-canvas-custom-image"
            />
          </View>
          {veilMode === "stage" ? (
            <>
              <View
                pointerEvents="none"
                style={[
                  styles.veil,
                  {
                    backgroundColor: reduceTransparency ? colors.stageVeilDense : colors.customDim,
                  },
                ]}
                testID="mobile-canvas-custom-dim"
              />
              <LinearGradient
                colors={[colors.customScrimTop, colors.customScrimMid, colors.customScrimBottom]}
                end={{ x: 0.5, y: 1 }}
                pointerEvents="none"
                start={{ x: 0.2, y: 0 }}
                style={StyleSheet.absoluteFill}
              />
            </>
          ) : null}
        </>
      ) : proceduralPattern !== undefined ? (
        <>
          <View style={StyleSheet.absoluteFill}>
            <PrintedGround
              effect={effect}
              palette={groundPalette}
              pattern={proceduralPattern}
              testID={`mobile-canvas-picture-${proceduralPattern}`}
            />
          </View>
          {veilMode === "stage" ? (
            <>
              <View
                pointerEvents="none"
                style={[styles.veil, { backgroundColor: stageVeil }]}
                testID="mobile-canvas-reading-veil"
              />
              <LinearGradient
                colors={[colors.atmosphereScrimStart, "transparent", colors.atmosphereScrimEnd]}
                end={{ x: 0.5, y: 1 }}
                pointerEvents="none"
                start={{ x: 0.2, y: 0 }}
                style={StyleSheet.absoluteFill}
                testID="mobile-canvas-gradient"
              />
            </>
          ) : null}
        </>
      ) : bundledSource !== undefined ? (
        <>
          <View
            style={[
              StyleSheet.absoluteFill,
              picture === "atmosphere"
                ? {
                    opacity:
                      veilMode === "none"
                        ? Math.min(1, atmosphereOpacity + 0.22)
                        : atmosphereOpacity,
                  }
                : effect.kind === "none"
                  ? null
                  : { opacity: PRINTED_PICTURE_OPACITY },
            ]}
          >
            <PrintedGround
              effect={effect}
              palette={groundPalette}
              source={bundledSource}
              testID={`mobile-canvas-picture-${picture}`}
            />
          </View>
          {veilMode === "stage" ? (
            <>
              <View
                pointerEvents="none"
                style={[styles.veil, { backgroundColor: stageVeil }]}
                testID="mobile-canvas-reading-veil"
              />
              <LinearGradient
                colors={[colors.atmosphereScrimStart, "transparent", colors.atmosphereScrimEnd]}
                end={{ x: 0.5, y: 1 }}
                pointerEvents="none"
                start={{ x: 0.2, y: 0 }}
                style={StyleSheet.absoluteFill}
                testID="mobile-canvas-gradient"
              />
            </>
          ) : null}
        </>
      ) : null}
      {props.root === true ? (
        <RootGroundContext.Provider value={true}>{content}</RootGroundContext.Provider>
      ) : (
        content
      )}
    </View>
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
  customPicture: {
    ...StyleSheet.absoluteFill,
    opacity: 0.9,
  },
  veil: {
    ...StyleSheet.absoluteFill,
  },
});
