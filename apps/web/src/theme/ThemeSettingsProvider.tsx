import {
  CUSTOM_THEME_PRESET_ID,
  GLASS_TINT_DEFAULTS,
  GLASS_TINT_FLOOR,
  GLASS_TINT_RESTS,
  LIGHT_GLASS_COAT_FLOOR,
  type SidebarVibrancyMode,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { enforceSidebarBackgroundAccessibility } from "@octant/domain/theme-policy";
import {
  DEFAULT_DARK_PAINT,
  DEFAULT_EDITOR_COLORS,
  resolveEditorColorProjection,
  type EditorColorProjection,
} from "@octant/theme/editor-colors";
import { inksOverGlass } from "@octant/theme/contrast";
import { CUSTOM_CONTRAST_SCALE } from "@octant/theme/custom-preset";
import { resolveEffectiveTokens, type ResolvedTheme } from "@octant/theme/fallback";
import type { ReadingPage } from "@octant/theme/reading-veil";
import { SIDE_COAT } from "@octant/theme/side-panels";
import { getDefaultToken } from "@octant/theme/tokens";
import {
  DEFAULT_TERMINAL_COLORS,
  resolveTerminalColorProjection,
  type TerminalColorProjection,
} from "@octant/theme/terminal-colors";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { getInjectedHostBridge } from "../shell/hostBridge";
import { approvalSurfacePalette } from "./approvalSurfacePalette";
import {
  publishIncreasedContrastSetting,
  SYSTEM_INCREASED_CONTRAST,
} from "./increasedContrastAttribute";
import { rememberThemeMode } from "./firstPaintTheme";
import { upgradeLegacyAccent } from "./accentSwatches";
import { useSideGlass } from "./sideGlass";
import { useMediaQueryMatches } from "./useMediaQueryMatches";
import type { TimestampFormatPreference } from "./timestampFormat";

const VARIABLE_ALIASES: Readonly<Record<string, ReadonlyArray<string>>> = {
  sidebar: ["sidebar-opaque"],
  workspace: ["surface", "surface-canvas"],
  floating: ["surface-raised"],
  control: ["surface-muted"],
  "control-hover": ["surface-hover"],
  selection: ["surface-selected"],
  border: ["border-subtle"],
  "focus-ring": ["focus"],
  "danger-text": ["destructive"],
};

// Roles the stylesheet repoints at their `-high-contrast` values under
// `data-octant-increased-contrast`; an inline colour would outrank that rule.
const HIGH_CONTRAST_TEXT_ROLES: ReadonlySet<string> = new Set([
  "text-strong",
  "text-primary",
  "text-secondary",
  "text-muted",
  "text-faint",
]);

/**
 * The coat each glass level paints, in percent. A Tint a person chose replaces
 * both levels and is clamped at paint time to the mode's floor; the saved value
 * is untouched. Light spreads the slider's range over the thicker coats it
 * needs, so a light page stays near white over a dark desktop.
 */
export function glassCoat(
  mode: "light" | "dark",
  tint: number | undefined,
): { readonly subtle: number; readonly strong: number } {
  if (tint === undefined) return GLASS_TINT_DEFAULTS[mode];
  const clamped = Math.max(tint, GLASS_TINT_FLOOR[mode]);
  if (mode === "dark") return { subtle: clamped, strong: clamped };
  const share = (clamped - GLASS_TINT_FLOOR.light) / (GLASS_TINT_CEILING - GLASS_TINT_FLOOR.light);
  const coat =
    LIGHT_GLASS_COAT_FLOOR + Math.min(1, share) * (GLASS_TINT_CEILING - LIGHT_GLASS_COAT_FLOOR);
  const laid = Math.round(coat * 100) / 100;
  return { subtle: laid, strong: laid };
}

/**
 * How dense the glass window paints its two grounds, in percent: the coat with
 * most of a second one over it, as one fill. The sidebar and the page share the
 * density and each keeps its own colour, so the step between them is the
 * theme's and shows over any desktop. One colour at two densities measured
 * 1.02:1 over a bright desktop and nothing over a dark one, and the window had
 * no structure. Kept under 90% in dark and 92% in light: over that the window
 * reads nearly opaque, which one coat exists to prevent. A light window whose
 * Tint a person chose may go past it, so the thick end of the slider still
 * does something.
 */
const GROUND_VEIL_SHARE = 55;
const GROUND_CEILING = { light: 92, dark: 90 } as const;
/** The thickest coat a person can choose, in percent. */
export const GLASS_TINT_CEILING = 90;

export function glassGround(mode: "light" | "dark", coat: number, chosen = false): number {
  const ceiling = chosen && mode === "light" ? 100 : GROUND_CEILING[mode];
  if (coat >= ceiling) return coat;
  const veil = Math.min(GROUND_VEIL_SHARE, Math.floor(((ceiling - coat) / (100 - coat)) * 100));
  return Math.round((100 - ((100 - coat) * (100 - veil)) / 100) * 100) / 100;
}

/**
 * How much of the sidebar's tone lies over a picture behind the whole window on
 * the panels beside the stage, in percent: what Glass is there, where the
 * desktop does not show. It is the slider's own way from its thickest coat to
 * its thinnest, through the coat the panels rest at where the slider does.
 */
export function sidePanelCoat(
  mode: "light" | "dark",
  glass: SidebarVibrancyMode,
  tint?: number,
): number {
  if (glass === "off") return 100;
  const coat = tint ?? GLASS_TINT_RESTS[mode][glass];
  const rest = GLASS_TINT_RESTS[mode].subtle;
  const floor = GLASS_TINT_FLOOR[mode];
  const { rests, thickest, thinnest } = SIDE_COAT;
  const way =
    coat < rest
      ? thinnest + ((rests - thinnest) * (Math.max(coat, floor) - floor)) / (rest - floor)
      : rests + ((thickest - rests) * (coat - rest)) / (GLASS_TINT_CEILING - rest);
  return Math.round(way * 100) / 100;
}

/** The glass colours written below, named in full so a stylesheet's read of one can be checked. */
const GLASS_VARIABLES = [
  "--octant-sidebar-translucent",
  "--octant-sidebar-translucent-subtle",
  "--octant-sidebar-translucent-strong",
  "--octant-sidebar-ground-subtle",
  "--octant-sidebar-ground-strong",
  "--octant-workspace-translucent",
  "--octant-workspace-translucent-subtle",
  "--octant-workspace-translucent-strong",
  "--octant-workspace-ground-subtle",
  "--octant-workspace-ground-strong",
  "--octant-text-secondary-glass-subtle",
  "--octant-text-secondary-glass-strong",
  "--octant-text-muted-glass-subtle",
  "--octant-text-muted-glass-strong",
] as const;

const IncreasedContrastContext = createContext<boolean | undefined>(undefined);

// Settings renders its own provider inside the window's. Closing Settings used
// to delete the root's theme while the window's provider stayed mounted with
// no reason to run again, so the window fell back to the stylesheet's dark
// default until a reload. Each mounted provider registers how it paints the
// root, and when one leaves, the most recent one still mounted paints again.
//
// A surface drawn over the whole window in a theme of its own (Zen, which is
// dark whichever theme the window wears) paints over the window's provider for
// as long as it is up. The two are siblings, so the window's own could
// otherwise repaint last, on a system switch at dusk, and turn Zen light.
interface MountedPaint {
  readonly paint: () => void;
  readonly overWindow: boolean;
}
const mountedPaints: MountedPaint[] = [];
const mountedContrastSettings: boolean[] = [];

function leave<T>(mounted: T[], entry: T): void {
  const index = mounted.lastIndexOf(entry);
  if (index !== -1) mounted.splice(index, 1);
}

function paintInFront(): void {
  (mountedPaints.findLast((entry) => entry.overWindow) ?? mountedPaints.at(-1))?.paint();
}

/** Notes the first thread in view in the sidebar's list; the answer puts it back at that height. */
function noteThreadInView(): (() => void) | undefined {
  const list = document.querySelector<HTMLElement>(".project-nav__list");
  // A list at its top stays at its top.
  if (list === null || list.scrollTop === 0) return undefined;
  const { top } = list.getBoundingClientRect();
  const row = [...list.querySelectorAll(".sidebar-navigation__thread-row")].find(
    (thread) => thread.getBoundingClientRect().bottom > top,
  );
  // A long list is placed by its own measurements and keeps its place by itself.
  if (row === undefined || row.closest(".project-threads__virtual-list") !== null) return undefined;
  const stood = row.getBoundingClientRect().top;
  return () => {
    if (row.isConnected) list.scrollTop += row.getBoundingClientRect().top - stood;
  };
}

/**
 * Whether the app is drawing increased contrast: the person's setting or the
 * system's preference, whichever asks. Outside the provider only the system
 * can ask.
 */
export function useIncreasedContrast(): boolean {
  const published = useContext(IncreasedContrastContext);
  const system = useMediaQueryMatches(SYSTEM_INCREASED_CONTRAST);
  return published ?? system;
}

/**
 * The theme with the system's wish for more contrast counted as the person's
 * own, for what is resolved from a theme and not drawn by a stylesheet.
 */
export function useAskedContrast(theme: ThemeSettings): ThemeSettings;
export function useAskedContrast(theme: ThemeSettings | undefined): ThemeSettings | undefined;
export function useAskedContrast(theme: ThemeSettings | undefined): ThemeSettings | undefined {
  const increasedContrast = useIncreasedContrast();
  return useMemo(
    () =>
      theme === undefined || theme.increasedContrast || !increasedContrast
        ? theme
        : { ...theme, increasedContrast },
    [theme, increasedContrast],
  );
}

const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

function systemDarkQuery(): MediaQueryList | undefined {
  return typeof window === "undefined" ? undefined : window.matchMedia?.(SYSTEM_DARK_QUERY);
}

function readSystemPrefersDark(): boolean {
  return systemDarkQuery()?.matches === true;
}

export function ThemeSettingsProvider(props: {
  readonly settings?: ThemeSettings;
  /**
   * Whether the mode is written to the app's first-paint storage key. On by
   * default; a page that is not the app (the component gallery) turns it off so
   * it cannot change what the next app window paints first.
   */
  readonly rememberMode?: boolean;
  /** Set by a surface that covers the window and keeps its own theme there. */
  readonly overWindow?: boolean;
  readonly children: ReactNode;
}) {
  const rememberMode = props.rememberMode ?? true;
  const overWindow = props.overWindow ?? false;
  const followsSystem = props.settings?.mode === "system";
  // Only a theme that follows the system listens, so a live light/dark switch
  // repaints without a reload while a fixed mode ignores the system entirely.
  const subscribeToSystemAppearance = useCallback(
    (onChange: () => void) => {
      const query = followsSystem ? systemDarkQuery() : undefined;
      query?.addEventListener?.("change", onChange);
      return () => query?.removeEventListener?.("change", onChange);
    },
    [followsSystem],
  );
  const systemPrefersDark = useSyncExternalStore(
    subscribeToSystemAppearance,
    readSystemPrefersDark,
    () => false,
  );

  const systemIncreasedContrast = useMediaQueryMatches(SYSTEM_INCREASED_CONTRAST);
  const systemReducedTransparency = useMediaQueryMatches("(prefers-reduced-transparency: reduce)");
  // Either trigger publishes the one attribute every high-contrast rule keys
  // off, so the in-app toggle and the system preference draw the same rules.
  // The setting alone used to set the attribute while the rules sat under the
  // media query, and the toggle changed no colours.
  const settingIncreasedContrast = props.settings?.increasedContrast === true;
  const increasedContrast = systemIncreasedContrast || settingIncreasedContrast;

  useLayoutEffect(() => {
    // Republishes when the system changes too, so the attribute follows it
    // even where the entry module's listener is not running.
    mountedContrastSettings.push(settingIncreasedContrast);
    publishIncreasedContrastSetting(settingIncreasedContrast);
    return () => {
      leave(mountedContrastSettings, settingIncreasedContrast);
      publishIncreasedContrastSetting(mountedContrastSettings.at(-1) ?? false);
    };
  }, [settingIncreasedContrast, increasedContrast]);

  const applied = useMemo(() => {
    if (props.settings === undefined) return undefined;
    // The one place stored overrides enter the renderer's painting: an accent
    // saved before the light fills were deepened is read as the same swatch.
    const accessible = enforceSidebarBackgroundAccessibility({
      ...props.settings,
      semanticOverrides: upgradeLegacyAccent(props.settings.semanticOverrides),
    });
    // The grey roles follow the combined value, so an OS that asks for
    // increased contrast gets them even while the in-app setting is off.
    return {
      accessible,
      resolved: resolveEffectiveTokens({ ...accessible, increasedContrast }, systemPrefersDark),
    };
  }, [props.settings, systemPrefersDark, increasedContrast]);

  // At the same scroll offset, rows of another height bring other threads into
  // view. Noted here, before the paint below takes the old density off the
  // page, and put back after it.
  const density = applied?.accessible.density;
  const putThreadBack = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(
    () => () => {
      putThreadBack.current = noteThreadInView();
    },
    [density],
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (applied === undefined) return;
    const { accessible, resolved } = applied;
    const paint = () => {
      root.style.setProperty("--octant-workspace-base", resolved.surfaces.base);
      root.style.setProperty("--octant-float", resolved.surfaces.popup);
      root.style.setProperty("--octant-card-surface", resolved.surfaces.card);
      root.style.setProperty("--oct-composer-tint", resolved.surfaces.composer);
      for (const [role, color] of Object.entries(resolved.painted)) {
        if (!(increasedContrast && HIGH_CONTRAST_TEXT_ROLES.has(role))) {
          root.style.setProperty(`--octant-${role}`, color);
        }
        for (const alias of VARIABLE_ALIASES[role] ?? []) {
          root.style.setProperty(`--octant-${alias}`, color);
        }
      }
      const coat = glassCoat(resolved.mode, accessible.glassTint);
      const chosen = accessible.glassTint !== undefined;
      const ground = (level: "subtle" | "strong") =>
        glassGround(resolved.mode, coat[level], chosen);
      for (const role of ["sidebar", "workspace"] as const) {
        const color = resolved.painted[role] ?? resolved.surfaces.base;
        for (const level of ["subtle", "strong"] as const) {
          root.style.setProperty(
            `--octant-${role}-translucent-${level}`,
            `color-mix(in srgb, ${color} ${coat[level]}%, transparent)`,
          );
          root.style.setProperty(
            `--octant-${role}-ground-${level}`,
            `color-mix(in srgb, ${color} ${ground(level)}%, transparent)`,
          );
        }
      }
      // The quiet inks lift only as far as each level's density asks, so a
      // dense window reads as calm as an opaque one.
      for (const level of ["subtle", "strong"] as const) {
        const inks = inksOverGlass(resolved.painted, resolved.mode, ground(level));
        root.style.setProperty(`--octant-text-secondary-glass-${level}`, inks.secondary);
        root.style.setProperty(`--octant-text-muted-glass-${level}`, inks.muted);
      }
      root.style.setProperty(
        "--octant-workspace-translucent",
        `color-mix(in srgb, ${resolved.surfaces.base} ${coat.subtle}%, transparent)`,
      );
      // Glass on the sidebar alone stands beside the opaque page, so it is the
      // painted sidebar colour, as dense as the ground of a whole glass window:
      // at the bare coat a caption over a bright desktop could not be read.
      root.style.setProperty(
        "--octant-sidebar-translucent",
        `color-mix(in srgb, var(--octant-sidebar) ${ground("subtle")}%, transparent)`,
      );
      root.dataset.octantThemeMode = resolved.mode;
      // Density, smoothing, and timestamp clock format are plain attributes the
      // stylesheets and shared time formatter read; the contrast step scales
      // the derived washes only for a Custom preset.
      root.dataset.octantDepth = increasedContrast ? "flat" : (accessible.depth ?? "flat");
      root.dataset.octantDensity = accessible.density ?? "comfortable";
      root.dataset.octantFontSmoothing = accessible.fontSmoothing === "off" ? "off" : "on";
      if (accessible.timestampFormat === undefined) {
        delete root.dataset.octantTimestampFormat;
      } else {
        root.dataset.octantTimestampFormat = accessible.timestampFormat;
      }
      const customId =
        resolved.mode === "light" ? accessible.lightPresetId : accessible.darkPresetId;
      const customSeeds =
        resolved.mode === "light" ? accessible.customThemeLight : accessible.customThemeDark;
      if (customId === CUSTOM_THEME_PRESET_ID && customSeeds !== undefined) {
        root.style.setProperty(
          "--oct-contrast-scale",
          String(CUSTOM_CONTRAST_SCALE[customSeeds.contrast]),
        );
      } else {
        root.style.removeProperty("--oct-contrast-scale");
      }
      if (rememberMode) rememberThemeMode(accessible.mode);
      root.dataset.octantReducedMotion = String(accessible.reducedMotion);
      root.dataset.octantReducedTransparency = String(
        accessible.reducedTransparency || systemReducedTransparency,
      );
      // Increased contrast keeps the monochrome chrome: colour as decoration is
      // the first thing that setting exists to take away. "default" and the
      // retired "vivid" both draw the colour look.
      root.dataset.octantStyle =
        increasedContrast || accessible.style === "mono" ? "mono" : "colour";
      root.style.colorScheme = resolved.mode;
      // The desktop owns the approval document; a window only reports the
      // palette it resolved, and only when it has the ordinary host bridge.
      const palette = approvalSurfacePalette(resolved);
      const reportPalette = getInjectedHostBridge()?.setApprovalSurfacePalette;
      if (palette !== undefined && reportPalette !== undefined) {
        void Promise.resolve(reportPalette(palette)).catch(() => undefined);
      }
    };
    const mounted: MountedPaint = { paint, overWindow };
    mountedPaints.push(mounted);
    paintInFront();
    return () => {
      for (const role of Object.keys(resolved.painted)) {
        root.style.removeProperty(`--octant-${role}`);
        for (const alias of VARIABLE_ALIASES[role] ?? []) {
          root.style.removeProperty(`--octant-${alias}`);
        }
      }
      root.style.removeProperty("--octant-workspace-base");
      root.style.removeProperty("--octant-float");
      root.style.removeProperty("--octant-card-surface");
      root.style.removeProperty("--oct-composer-tint");
      for (const name of GLASS_VARIABLES) root.style.removeProperty(name);
      delete root.dataset.octantThemeMode;
      delete root.dataset.octantDepth;
      delete root.dataset.octantDensity;
      delete root.dataset.octantFontSmoothing;
      delete root.dataset.octantTimestampFormat;
      root.style.removeProperty("--oct-contrast-scale");
      delete root.dataset.octantReducedMotion;
      delete root.dataset.octantReducedTransparency;
      delete root.dataset.octantStyle;
      root.style.removeProperty("color-scheme");
      leave(mountedPaints, mounted);
      paintInFront();
    };
  }, [applied, increasedContrast, overWindow, rememberMode, systemReducedTransparency]);

  useLayoutEffect(() => {
    putThreadBack.current?.();
    putThreadBack.current = undefined;
  }, [density]);

  const resolved = applied?.resolved;
  // A tool stands on the picture behind the window, and its code reads there too.
  const side = useSideGlass();
  const beside = side !== undefined && side.mode === resolved?.mode ? side.ground : undefined;
  const editorColors = useMemo(
    () =>
      resolved === undefined
        ? undefined
        : resolveEditorColorProjection(resolved, {
            increasedContrast,
            ...(beside === undefined ? {} : { beside }),
          }),
    [resolved, increasedContrast, beside],
  );
  const terminalColors = useMemo(
    () =>
      resolved === undefined
        ? undefined
        : resolveTerminalColorProjection(resolved, { increasedContrast }),
    [resolved, increasedContrast],
  );
  // Without settings this provider paints nothing, so the page is still the
  // one the provider outside it painted.
  const outerPaint = useContext(PaintedThemeContext);
  // When a theme is loaded without `timestampFormat`, provide explicit `null`
  // (locale default) rather than `undefined`, so mounted children immediately
  // drop any previous clock format during render before the layout effect
  // clears `data-octant-timestamp-format` on the document root.
  const timestampFormat: TimestampFormatPreference | undefined =
    applied === undefined ? undefined : (applied.accessible.timestampFormat ?? null);
  return (
    <IncreasedContrastContext.Provider value={increasedContrast}>
      <TimestampFormatContext.Provider value={timestampFormat}>
        <EditorColorContext.Provider value={editorColors}>
          <TerminalColorContext.Provider value={terminalColors}>
            <PaintedThemeContext.Provider value={resolved ?? outerPaint}>
              {props.children}
            </PaintedThemeContext.Provider>
          </TerminalColorContext.Provider>
        </EditorColorContext.Provider>
      </TimestampFormatContext.Provider>
    </IncreasedContrastContext.Provider>
  );
}

const TimestampFormatContext = createContext<TimestampFormatPreference | undefined>(undefined);

/**
 * The theme's configured timestamp clock format (`"12h"` or `"24h"`), `null`
 * when the mounted theme explicitly leaves it unset (locale default), or
 * `undefined` outside a `ThemeSettingsProvider`. Components subscribing to
 * this hook re-render immediately when the theme setting changes.
 */
export function useTimestampFormat(): TimestampFormatPreference | undefined {
  return useContext(TimestampFormatContext);
}

const EditorColorContext = createContext<EditorColorProjection | undefined>(undefined);

/**
 * The colors a code editor draws with in the theme this window resolved, so
 * an open editor repaints when the theme or the system appearance changes.
 * Without a theme the stylesheet's own dark default is what the page shows.
 */
export function useEditorColorProjection(): EditorColorProjection {
  return useContext(EditorColorContext) ?? DEFAULT_EDITOR_COLORS;
}

const TerminalColorContext = createContext<TerminalColorProjection | undefined>(undefined);

/**
 * The colors a terminal draws with in the theme this window resolved, so an
 * open terminal repaints when the theme, contrast, or system appearance
 * changes. Without a theme the stylesheet's own dark default is what the
 * page shows.
 */
export function useTerminalColorProjection(): TerminalColorProjection {
  return useContext(TerminalColorContext) ?? DEFAULT_TERMINAL_COLORS;
}

/** The roles as this window paints them, in the scheme it resolved. */
export type PaintedTheme = Pick<ResolvedTheme, "mode" | "painted">;

const DEFAULT_PAINT: PaintedTheme = { mode: "dark", painted: DEFAULT_DARK_PAINT };

const PaintedThemeContext = createContext<PaintedTheme | undefined>(undefined);

/** What this window is painted in, for what works a colour out from more than one role. */
export function usePaintedTheme(): PaintedTheme {
  return useContext(PaintedThemeContext) ?? DEFAULT_PAINT;
}

/**
 * The page this window reads on and the quietest ink a page uses,
 * so a ground knows how much of itself the theme's text can stand.
 */
export function useReadingPage(): ReadingPage {
  const { mode, painted } = usePaintedTheme();
  return useMemo(() => {
    const role = (id: string) => painted[id] ?? getDefaultToken(id, mode);
    return { mode, page: role("workspace"), ink: role("text-muted") };
  }, [mode, painted]);
}
