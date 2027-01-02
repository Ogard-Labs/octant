import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Platform,
  View,
  useColorScheme,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { ThemeSettings } from "@octant/contracts/theme";
import type { TerminalColorProjection } from "@octant/theme/terminal-colors";
import { pageGrounds, type PageGrounds } from "./pageGrounds";
import { resolveThemeScheme, type ColorSchemePreference } from "./resolveThemeScheme";
import type {
  AccentStylePreference,
  MobileCustomTheme,
  MobileThemePresetId,
  SurfaceStylePreference,
} from "./themeTypes";
import { DEFAULT_EFFECT, landscapeOf, type GroundPicture } from "./groundPrint";
import { landscapeDot, toneAt } from "./landscape";
import { canvasLookThemeSettings } from "./lookTheme";
import {
  colorsForScheme,
  hasActiveGroundPicture,
  openRowColors,
  terminalColorsForScheme,
  type LitGrounds,
  type ThemeColors,
  type ThemeScheme,
} from "./tokens";

export type { ColorSchemePreference } from "./resolveThemeScheme";
export type {
  AccentStylePreference,
  MobileCustomTheme,
  MobileThemePresetId,
  SurfaceStylePreference,
} from "./themeTypes";

export interface ThemeContextValue extends PageGrounds {
  readonly preference: ColorSchemePreference;
  readonly scheme: ThemeScheme;
  readonly surfaceStyle: SurfaceStylePreference;
  readonly accentStyle: AccentStylePreference;
  readonly themePresetId: MobileThemePresetId;
  readonly customTheme?: MobileCustomTheme | undefined;
  /** A theme that stands in for the phone's own: a computer's, or a Canvas's look. */
  readonly followed?: ThemeSettings | undefined;
  readonly reduceTransparency: boolean;
  readonly increasedContrast: boolean;
  /** Whether a background picture is active after accessibility checks (Increase Contrast). */
  readonly backgroundActive: boolean;
  /** That picture, or the plain page. */
  readonly background: GroundPicture;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export { resolveThemeScheme };

export function ThemeProvider(props: {
  readonly children: ReactNode;
  readonly preference: ColorSchemePreference;
  readonly surfaceStyle?: SurfaceStylePreference;
  readonly accentStyle?: AccentStylePreference;
  readonly themePresetId?: MobileThemePresetId;
  readonly customTheme?: MobileCustomTheme | undefined;
  readonly backgroundPicture?: GroundPicture | undefined;
  readonly customBackgroundUri?: string | undefined;
  /** From one dot of a landscape to the next, in points. */
  readonly backgroundDots?: number | undefined;
  /** Override for tests; live apps observe system Reduce Transparency automatically. */
  readonly reduceTransparencyOverride?: boolean | undefined;
  /** Override for tests; live apps observe system Increase Contrast automatically. */
  readonly increasedContrastOverride?: boolean | undefined;
}) {
  const systemScheme = useColorScheme();
  const [systemReduceTransparency, setSystemReduceTransparency] = useState(false);
  const [systemIncreasedContrast, setSystemIncreasedContrast] = useState(false);

  useEffect(() => {
    let active = true;
    if (typeof AccessibilityInfo?.isReduceTransparencyEnabled === "function") {
      void AccessibilityInfo.isReduceTransparencyEnabled()
        .then((enabled) => {
          if (active) setSystemReduceTransparency(enabled);
        })
        .catch(() => undefined);
    }
    const transparencySub =
      typeof AccessibilityInfo?.addEventListener === "function"
        ? AccessibilityInfo.addEventListener("reduceTransparencyChanged", (enabled) => {
            if (active) setSystemReduceTransparency(enabled);
          })
        : undefined;

    const android = Platform.OS === "android";
    const contrastPromise = android
      ? AccessibilityInfo?.isHighTextContrastEnabled?.()
      : AccessibilityInfo?.isDarkerSystemColorsEnabled?.();
    void contrastPromise
      ?.then((enabled) => {
        if (active) setSystemIncreasedContrast(enabled);
      })
      .catch(() => undefined);
    const contrastSub =
      typeof AccessibilityInfo?.addEventListener === "function"
        ? AccessibilityInfo.addEventListener(
            android ? "highTextContrastChanged" : "darkerSystemColorsChanged",
            (enabled) => {
              if (active) setSystemIncreasedContrast(enabled);
            },
          )
        : undefined;

    return () => {
      active = false;
      transparencySub?.remove();
      contrastSub?.remove();
    };
  }, []);

  const reduceTransparency = props.reduceTransparencyOverride ?? systemReduceTransparency;
  const increasedContrast = props.increasedContrastOverride ?? systemIncreasedContrast;
  const surfaceStyle: SurfaceStylePreference =
    reduceTransparency || increasedContrast ? "flat" : (props.surfaceStyle ?? "glass");
  const accentStyle: AccentStylePreference = increasedContrast
    ? "mono"
    : (props.accentStyle ?? "colour");
  const themePresetId: MobileThemePresetId = props.themePresetId ?? "system";
  const backgroundActive = hasActiveGroundPicture({
    picture: props.backgroundPicture,
    customImageUri: props.customBackgroundUri,
    increasedContrast,
  });

  const background = backgroundActive ? (props.backgroundPicture ?? "plain") : "plain";
  const landscape = increasedContrast ? undefined : landscapeOf(props.backgroundPicture ?? "plain");
  const cell = landscapeDot(props.backgroundDots ?? DEFAULT_EFFECT.cell);

  const customTheme = props.customTheme;
  const value = useMemo(() => {
    const scheme = resolveThemeScheme(props.preference, systemScheme);
    const paint = (lit?: LitGrounds) =>
      colorsForScheme(scheme, accentStyle, undefined, {
        presetId: themePresetId,
        customTheme,
        increasedContrast,
        surfaceStyle,
        overPicture: backgroundActive,
        lit,
      });
    return {
      preference: props.preference,
      scheme,
      surfaceStyle,
      accentStyle,
      themePresetId,
      ...(customTheme === undefined ? {} : { customTheme }),
      reduceTransparency,
      increasedContrast,
      backgroundActive,
      background,
      ...pageGrounds({
        chosen: landscape && { kind: landscape, cell },
        background,
        accentStyle,
        reduceTransparency,
        scheme,
        paint,
      }),
    } satisfies ThemeContextValue;
  }, [
    accentStyle,
    background,
    backgroundActive,
    cell,
    customTheme,
    increasedContrast,
    landscape,
    props.preference,
    reduceTransparency,
    surfaceStyle,
    systemScheme,
    themePresetId,
  ]);

  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>;
}

export function PairedPalette(props: {
  readonly settings: ThemeSettings | undefined;
  readonly children: ReactNode;
}) {
  const local = useTheme();
  const value = useMemo<ThemeContextValue>(() => {
    const settings = props.settings;
    if (!settings) return local;
    const increasedContrast = local.increasedContrast || settings.increasedContrast;
    const accentStyle = settings.style === "mono" || increasedContrast ? "mono" : "colour";
    const surfaceStyle: SurfaceStylePreference =
      local.reduceTransparency || increasedContrast ? "flat" : local.surfaceStyle;
    const backgroundActive = increasedContrast ? false : local.backgroundActive;
    const background = backgroundActive ? local.background : "plain";
    const paint = (lit?: LitGrounds) =>
      colorsForScheme(local.scheme, accentStyle, settings, {
        increasedContrast,
        surfaceStyle,
        overPicture: backgroundActive,
        lit,
      });
    return {
      ...local,
      followed: settings,
      accentStyle,
      surfaceStyle,
      increasedContrast,
      backgroundActive,
      background,
      ...pageGrounds({
        chosen: increasedContrast ? undefined : local.landscape,
        background,
        accentStyle,
        reduceTransparency: local.reduceTransparency,
        scheme: local.scheme,
        paint,
      }),
    };
  }, [local, props.settings]);
  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>;
}

/**
 * For what stands on a ground of its own over the page: a sheet, the message
 * box, a card that asks. Its fills have no landscape to stand out from.
 */
export function OwnGround(props: { readonly children: ReactNode }) {
  const page = useContext(ThemeContext);
  const own = useMemo(() => page && { ...page, ...page.own }, [page]);
  return <ThemeContext.Provider value={own}>{props.children}</ThemeContext.Provider>;
}

/**
 * Draws a Canvas's own blocks in its look: the look's scheme and palette
 * whatever the phone's, on the look's ground. A Canvas without a look draws
 * in the phone's theme, as before.
 */
export function CanvasLookPalette(props: {
  readonly brand: Readonly<Record<string, string>> | undefined;
  readonly style?: StyleProp<ViewStyle>;
  /** Added to `style` when a look paints the ground. */
  readonly lookStyle?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly children: ReactNode;
}) {
  const local = useTheme();
  const look = useMemo(() => canvasLookThemeSettings(props.brand), [props.brand]);
  const value = useMemo<ThemeContextValue | undefined>(() => {
    if (look === undefined) return undefined;
    const colors = colorsForScheme(look.scheme, "colour", look.settings, {
      increasedContrast: local.increasedContrast,
      surfaceStyle: local.surfaceStyle,
    });
    return {
      ...local,
      followed: look.settings,
      scheme: look.scheme,
      accentStyle: "colour",
      ...pageGrounds({
        chosen: undefined,
        background: "plain",
        accentStyle: "colour",
        reduceTransparency: local.reduceTransparency,
        scheme: look.scheme,
        paint: () => colors,
      }),
    };
  }, [local, look]);
  if (value === undefined) {
    return (
      <View onLayout={props.onLayout} style={props.style} testID={props.testID}>
        {props.children}
      </View>
    );
  }
  return (
    <ThemeContext.Provider value={value}>
      <View
        onLayout={props.onLayout}
        style={[props.style, props.lookStyle, { backgroundColor: value.colors.canvas }]}
        testID={props.testID}
      >
        {props.children}
      </View>
    </ThemeContext.Provider>
  );
}

/**
 * The theme where the component stands. One that is a whole sheet asks for
 * `"sheet"`: it reads its colours on the page that opens it, whose fills stand
 * out from a landscape no sheet has behind it.
 */
export function useTheme(ground: "page" | "sheet" = "page"): ThemeContextValue {
  const page = useContext(ThemeContext);
  if (page === undefined) {
    throw new Error("useTheme requires ThemeProvider.");
  }
  return useMemo(() => (ground === "sheet" ? { ...page, ...page.own } : page), [ground, page]);
}

/** The colours of the row a list is showing, over the theme's own sidebar or a landscape's. */
export function openRow(
  theme: Pick<PageGrounds, "colors" | "landscape" | "sidebarSheet"> & {
    readonly scheme: ThemeScheme;
  },
): ThemeColors {
  const { colors, landscape, scheme, sidebarSheet } = theme;
  return landscape === undefined
    ? openRowColors(colors, scheme)
    : openRowColors(colors, scheme, toneAt(sidebarSheet, 0.5), colors.sidebarLit);
}

/** The theme's colours for a list row, which are others on the one the list is showing. */
export function useRowColors(open: boolean): ThemeColors {
  const theme = useTheme();
  const { colors } = theme;
  return useMemo(() => (open ? openRow(theme) : colors), [colors, open, theme]);
}

/** What a terminal draws in, on the well it stands in. */
export function useTerminalColors(): TerminalColorProjection {
  const theme = useTheme();
  const { accentStyle, customTheme, followed, increasedContrast, scheme, themePresetId } = theme;
  const well = theme.colors.instrumentWell;
  return useMemo(() => {
    const own = terminalColorsForScheme(scheme, accentStyle, followed, {
      customTheme,
      increasedContrast,
      presetId: themePresetId,
    });
    return { ...own, palette: { ...own.palette, background: well, cursorAccent: well } };
  }, [accentStyle, customTheme, followed, increasedContrast, scheme, themePresetId, well]);
}

/** Optional theme access for leaves that may render outside ThemeProvider in tests. */
export function useOptionalTheme(): ThemeContextValue | undefined {
  return useContext(ThemeContext);
}
