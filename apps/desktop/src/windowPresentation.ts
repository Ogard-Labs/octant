import type { HostWindowMaterial } from "@octant/contracts/desktop-bridge";
import { NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT } from "@octant/contracts/shell";

export type ResolvedSidebarMaterial = "opaque" | "translucent";

/**
 * The native material behind the window's web contents: macOS 26's
 * NSGlassEffectView, Electron's sidebar vibrancy (NSVisualEffectView) on an
 * older macOS, or Windows 11's Mica. The renderer paints its one translucent
 * coat over whichever it is, and an opaque wash when there is none.
 */
export type WindowMaterial = HostWindowMaterial;

/** Windows 11 22H2, the first build where Electron's `backgroundMaterial` draws. */
const WINDOWS_BACKGROUND_MATERIAL_BUILD = 22_621;

/**
 * Whether this system draws a native window material at all. macOS always
 * has vibrancy; Windows needs 11 22H2 for Mica; Linux has nothing to match,
 * and its window stays opaque rather than faking glass.
 */
export function nativeMaterialSupported(platform: NodeJS.Platform, release: string): boolean {
  if (platform === "darwin") return true;
  if (platform !== "win32") return false;
  const build = Number(/^\d+\.\d+\.(\d+)/.exec(release)?.[1] ?? Number.NaN);
  return Number.isInteger(build) && build >= WINDOWS_BACKGROUND_MATERIAL_BUILD;
}
export const INITIAL_SIDEBAR_MATERIAL_PREFERENCE = "opaque" as const;

/**
 * AppKit close-button frame height. Electron's WindowButtonsProxy uses this
 * when a custom `trafficLightPosition` is set:
 * `NSTitlebarContainerView.height = buttonHeight + 2 * y`.
 */
export const MACOS_TRAFFIC_LIGHT_BUTTON_HEIGHT = 14;

/** Compact title row the renderer paints under macOS hiddenInset. */
export const COMPACT_TITLE_ROW_HEIGHT = 34;

export type TrafficLightPosition = { readonly x: number; readonly y: number };

/**
 * Native overlay height Electron will give the titlebar container. `undefined`
 * means we never called `setMargin`, so AppKit keeps the default hiddenInset
 * container instead of growing one to `buttonHeight + 2 * y`.
 */
export function nativeTitlebarContainerHeight(
  trafficLightPosition: TrafficLightPosition | undefined,
): number | "appkit-default" {
  if (trafficLightPosition === undefined) return "appkit-default";
  return MACOS_TRAFFIC_LIGHT_BUTTON_HEIGHT + 2 * trafficLightPosition.y;
}

export interface WindowPresentationInput {
  readonly platform: NodeJS.Platform;
  readonly sidebarMaterial: "opaque" | "system";
  readonly sidebarVibrancyMode: "off" | "subtle" | "strong";
  readonly compositionSupported: boolean;
  readonly performanceSafe: boolean;
  readonly prefersReducedTransparency: boolean;
  readonly highContrast: boolean;
  /**
   * Whether macOS 26's NSGlassEffectView can be attached: the system has it
   * and Octant's window glass module loaded and has not failed to attach.
   */
  readonly nativeGlassAvailable: boolean;
}

/**
 * Why the host will not draw Glass, as the renderer words it. Absent when
 * nothing stands in the way, which is also what a person who chose Off sees.
 */
export type GlassRefusal =
  | "unsupported-platform"
  | "reduced-transparency"
  | "increased-contrast"
  | "thermal-pressure";

export const GLASS_REFUSALS: ReadonlyArray<GlassRefusal> = [
  "unsupported-platform",
  "reduced-transparency",
  "increased-contrast",
  "thermal-pressure",
];

/**
 * What an opaque window shows before its page has painted: the dark default
 * theme's page, which the renderer's stylesheet paints first too.
 */
export const OPAQUE_WINDOW_COLOR = "#141519" as const;

export interface WindowPresentation {
  /** CSS pixels reserved by macOS hiddenInset before renderer hit targets. */
  readonly interactiveTitlebarInset: number;
  readonly browserWindow:
    | {
        readonly backgroundColor: "#00000000";
        readonly titleBarStyle: "hiddenInset";
        readonly transparent: true;
        readonly vibrancy?: "sidebar";
      }
    | {
        readonly backgroundColor: typeof OPAQUE_WINDOW_COLOR;
        readonly frame: true;
      };
  readonly material: ResolvedSidebarMaterial;
  readonly windowMaterial: WindowMaterial | null;
  /** What stands in the way of Glass right now, whatever the person chose. */
  readonly glassRefusal: GlassRefusal | null;
}

export interface NativeThemePort {
  readonly prefersReducedTransparency: boolean;
  readonly shouldUseHighContrastColors: boolean;
  readonly on: (event: "updated", listener: () => void) => void;
  readonly off: (event: "updated", listener: () => void) => void;
}

export interface PresentationWindowPort {
  /**
   * Puts `material` behind the web contents and takes any other away. Answers
   * false only when native glass would not attach, so the controller can fall
   * back to vibrancy before it tells the renderer anything.
   */
  readonly applyWindowMaterial: (material: WindowMaterial | null) => boolean;
  readonly publishResolvedMaterial: (material: ResolvedSidebarMaterial) => void;
  /**
   * Tells the renderer which native material is actually applied. The
   * renderer keeps a near-opaque wash until the host names one, because a
   * translucent CSS material over a transparent window shows the desktop
   * behind it sharp when nothing is frosting it natively.
   */
  readonly publishWindowMaterial: (material: WindowMaterial | null) => void;
  /** Tells the renderer why Glass is refused, so Settings can say so. */
  readonly publishGlassRefusal: (refusal: GlassRefusal | null) => void;
}

interface CreateWindowPresentationControllerOptions {
  readonly window: PresentationWindowPort;
  readonly nativeTheme: NativeThemePort;
  readonly platform: NodeJS.Platform;
  readonly sidebarMaterial: "opaque" | "system";
  readonly sidebarVibrancyMode: "off" | "subtle" | "strong";
  readonly compositionSupported: boolean;
  readonly nativeGlassAvailable: boolean;
  readonly performanceSafe: boolean;
  /** One line per change of what the gate saw, for the app's log. */
  readonly report?: (line: string) => void;
}

export interface WindowPresentationController {
  readonly refresh: () => WindowPresentation;
  readonly update: (
    input: Partial<
      Pick<WindowPresentationInput, "sidebarMaterial" | "performanceSafe" | "sidebarVibrancyMode">
    >,
  ) => WindowPresentation;
  readonly dispose: () => void;
}

export type ThermalState = "critical" | "fair" | "nominal" | "serious" | "unknown";

export interface PowerMonitorPort {
  readonly getCurrentThermalState: () => ThermalState;
  readonly on: (
    event: "thermal-state-change",
    listener: (details: { readonly state: ThermalState }) => void,
  ) => unknown;
  readonly off: (
    event: "thermal-state-change",
    listener: (details: { readonly state: ThermalState }) => void,
  ) => unknown;
}

/** The first thing that stands in the way of Glass, in the order a person could undo it. */
export function resolveGlassRefusal(
  input: Pick<
    WindowPresentationInput,
    | "platform"
    | "compositionSupported"
    | "performanceSafe"
    | "prefersReducedTransparency"
    | "highContrast"
  >,
): GlassRefusal | null {
  if ((input.platform !== "darwin" && input.platform !== "win32") || !input.compositionSupported)
    return "unsupported-platform";
  if (input.prefersReducedTransparency) return "reduced-transparency";
  if (input.highContrast) return "increased-contrast";
  if (!input.performanceSafe) return "thermal-pressure";
  return null;
}

export function resolveWindowPresentation(input: WindowPresentationInput): WindowPresentation {
  const glassRefusal = resolveGlassRefusal(input);
  const translucent =
    glassRefusal === null &&
    input.sidebarMaterial === "system" &&
    input.sidebarVibrancyMode !== "off";
  const windowMaterial: WindowMaterial | null = !translucent
    ? null
    : input.platform === "win32"
      ? "mica"
      : input.nativeGlassAvailable
        ? "glass"
        : "sidebar";
  return {
    interactiveTitlebarInset: input.platform === "darwin" ? NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT : 0,
    browserWindow:
      input.platform === "darwin"
        ? {
            backgroundColor: "#00000000",
            // Omit trafficLightPosition: specifying y resizes NSTitlebarContainerView
            // to buttonHeight + 2*y and that native overlay eats title-row clicks.
            titleBarStyle: "hiddenInset",
            transparent: true,
            // A window constructed while the vibrancy conditions already hold
            // gets its NSVisualEffectView from the first frame instead of
            // waiting for the controller's runtime refresh. Native glass is a
            // view the controller attaches, so it asks for no vibrancy here.
            ...(windowMaterial === "sidebar" ? { vibrancy: "sidebar" as const } : {}),
          }
        : {
            // Mica too starts from the opaque frame: the controller makes the
            // background clear only once it has set the material, so the
            // first frame never shows a black or sharp window.
            backgroundColor: OPAQUE_WINDOW_COLOR,
            frame: true,
          },
    material: translucent ? "translucent" : "opaque",
    windowMaterial,
    glassRefusal,
  };
}

export function describeGlassGate(
  input: WindowPresentationInput,
  presentation: Pick<WindowPresentation, "material" | "windowMaterial" | "glassRefusal">,
): string {
  return (
    `[octant] window glass gate: platform=${input.platform} material=${input.sidebarMaterial} ` +
    `mode=${input.sidebarVibrancyMode} composition=${input.compositionSupported} ` +
    `nativeGlass=${input.nativeGlassAvailable} ` +
    `performanceSafe=${input.performanceSafe} reducedTransparency=${input.prefersReducedTransparency} ` +
    `increasedContrast=${input.highContrast} -> ${presentation.material}` +
    (presentation.windowMaterial === null ? "" : ` ${presentation.windowMaterial}`) +
    (presentation.glassRefusal === null ? "" : ` (refused: ${presentation.glassRefusal})`)
  );
}

export function createWindowPresentationController(
  options: CreateWindowPresentationControllerOptions,
): WindowPresentationController {
  let sidebarMaterial = options.sidebarMaterial;
  let sidebarVibrancyMode = options.sidebarVibrancyMode;
  let performanceSafe = options.performanceSafe;
  let nativeGlassAvailable = options.nativeGlassAvailable;
  let lastReported = "";
  const resolve = () => {
    const input = {
      platform: options.platform,
      sidebarMaterial,
      sidebarVibrancyMode,
      compositionSupported: options.compositionSupported,
      nativeGlassAvailable,
      performanceSafe,
      prefersReducedTransparency: options.nativeTheme.prefersReducedTransparency,
      highContrast: options.nativeTheme.shouldUseHighContrastColors,
    };
    const presentation = resolveWindowPresentation(input);
    const line = describeGlassGate(input, presentation);
    if (line !== lastReported) {
      lastReported = line;
      options.report?.(line);
    }
    return presentation;
  };
  let lastPublished:
    | {
        readonly material: WindowPresentation["material"];
        readonly windowMaterial: WindowPresentation["windowMaterial"];
        readonly glassRefusal: WindowPresentation["glassRefusal"];
      }
    | undefined;
  const applyAndPublish = (force: boolean) => {
    let presentation = resolve();
    if (
      !force &&
      lastPublished !== undefined &&
      lastPublished.material === presentation.material &&
      lastPublished.windowMaterial === presentation.windowMaterial &&
      lastPublished.glassRefusal === presentation.glassRefusal
    ) {
      return presentation;
    }
    // Glass that will not attach once is not tried again for this window: the
    // window keeps sidebar vibrancy, which every supported macOS draws, and
    // the renderer only ever hears about the material that is really there.
    if (!options.window.applyWindowMaterial(presentation.windowMaterial)) {
      nativeGlassAvailable = false;
      presentation = resolve();
      options.window.applyWindowMaterial(presentation.windowMaterial);
    }
    lastPublished = {
      material: presentation.material,
      windowMaterial: presentation.windowMaterial,
      glassRefusal: presentation.glassRefusal,
    };
    options.window.publishResolvedMaterial(presentation.material);
    options.window.publishWindowMaterial(presentation.windowMaterial);
    options.window.publishGlassRefusal(presentation.glassRefusal);
    return presentation;
  };
  const refresh = () => applyAndPublish(true);
  const handleNativeThemeUpdated = () => {
    applyAndPublish(false);
  };
  options.nativeTheme.on("updated", handleNativeThemeUpdated);
  refresh();
  return {
    refresh,
    update: (input) => {
      if (input.sidebarMaterial !== undefined) sidebarMaterial = input.sidebarMaterial;
      if (input.performanceSafe !== undefined) performanceSafe = input.performanceSafe;
      if (input.sidebarVibrancyMode !== undefined) sidebarVibrancyMode = input.sidebarVibrancyMode;
      return applyAndPublish(true);
    },
    dispose: () => options.nativeTheme.off("updated", handleNativeThemeUpdated),
  };
}

interface ObserveThermalPerformanceOptions {
  readonly platform: NodeJS.Platform;
  readonly powerMonitor: PowerMonitorPort;
  readonly updatePerformanceSafe: (safe: boolean) => void;
  readonly report?: (line: string) => void;
}

/**
 * Glass is a material, not an animation, so it does not ask the system's
 * rich-animation hint: that reads false in a remote-desktop session and under
 * Reduce motion, and it made Glass refuse on a Mac driven over screen sharing.
 * Only the thermal state gates it.
 */
export function thermalStateAllowsGlass(state: ThermalState): boolean {
  return state === "nominal" || state === "fair";
}

/**
 * What the gate starts from, before the thermal observer runs. Starting from
 * `false` made every launch log "refused: thermal-pressure" on a cool Mac, and
 * the first line is the one a person reads.
 */
export function glassSafeAtStart(
  platform: NodeJS.Platform,
  powerMonitor: Pick<PowerMonitorPort, "getCurrentThermalState">,
): boolean {
  // Electron reports a thermal state only on macOS; elsewhere nothing to hold back.
  return platform !== "darwin" || thermalStateAllowsGlass(powerMonitor.getCurrentThermalState());
}

export function observeThermalPerformance(options: ObserveThermalPerformanceOptions): () => void {
  if (options.platform !== "darwin") {
    options.updatePerformanceSafe(true);
    return () => undefined;
  }
  const update = ({ state }: { readonly state: ThermalState }) => {
    options.report?.(`[octant] window glass gate: thermalState=${state}`);
    options.updatePerformanceSafe(thermalStateAllowsGlass(state));
  };
  options.powerMonitor.on("thermal-state-change", update);
  update({ state: options.powerMonitor.getCurrentThermalState() });
  return () => options.powerMonitor.off("thermal-state-change", update);
}
