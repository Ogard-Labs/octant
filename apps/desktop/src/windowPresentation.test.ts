import { describe, expect, it, vi } from "vitest";
import { NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT } from "@octant/contracts/shell";
import {
  COMPACT_TITLE_ROW_HEIGHT,
  INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
  MACOS_TRAFFIC_LIGHT_BUTTON_HEIGHT,
  createWindowPresentationController,
  describeGlassGate,
  glassSafeAtStart,
  nativeMaterialSupported,
  resolveGlassRefusal,
  nativeTitlebarContainerHeight,
  observeThermalPerformance,
  resolveWindowPresentation,
  type NativeThemePort,
  type PowerMonitorPort,
  type PresentationWindowPort,
} from "./windowPresentation";

function system(overrides: Partial<Parameters<typeof resolveWindowPresentation>[0]> = {}) {
  return {
    platform: "darwin" as NodeJS.Platform,
    sidebarMaterial: "system" as const,
    sidebarVibrancyMode: "subtle" as const,
    compositionSupported: true,
    performanceSafe: true,
    prefersReducedTransparency: false,
    highContrast: false,
    nativeGlassAvailable: false,
    ...overrides,
  };
}

/** A window whose native glass attaches, or (`attaches` false) never does. */
function fakeWindow(attaches = true) {
  return {
    applyWindowMaterial: vi.fn(
      (material: "glass" | "sidebar" | "mica" | null) => material !== "glass" || attaches,
    ),
    publishResolvedMaterial: vi.fn(),
    publishWindowMaterial: vi.fn(),
    publishGlassRefusal: vi.fn(),
  } satisfies PresentationWindowPort;
}

function quietTheme(): NativeThemePort & { fire: () => void } {
  let listener: (() => void) | undefined;
  return {
    prefersReducedTransparency: false,
    shouldUseHighContrastColors: false,
    on: (_event, next) => {
      listener = next;
    },
    off: () => {
      listener = undefined;
    },
    fire: () => listener?.(),
  };
}

describe("resolveWindowPresentation", () => {
  it("uses the supported macOS hidden-inset window without a custom traffic-light overlay", () => {
    const presentation = resolveWindowPresentation(system());
    expect(presentation).toEqual({
      interactiveTitlebarInset: NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT,
      browserWindow: {
        backgroundColor: "#00000000",
        titleBarStyle: "hiddenInset",
        transparent: true,
        vibrancy: "sidebar",
      },
      material: "translucent",
      windowMaterial: "sidebar",
      glassRefusal: null,
    });
    expect(presentation.browserWindow).not.toHaveProperty("trafficLightPosition");
    expect(nativeTitlebarContainerHeight(undefined)).toBe("appkit-default");
  });

  it("does not enlarge NSTitlebarContainerView past the compact title row", () => {
    expect(nativeTitlebarContainerHeight(undefined)).toBe("appkit-default");
    expect(resolveWindowPresentation(system()).browserWindow).not.toHaveProperty(
      "trafficLightPosition",
    );
    // Electron WindowButtonsProxy: height = buttonHeight + 2 * y. The former
    // { x: 16, y: 18 } made a ~50px native overlay that covered the 34px row.
    expect(nativeTitlebarContainerHeight({ x: 16, y: 18 })).toBe(
      MACOS_TRAFFIC_LIGHT_BUTTON_HEIGHT + 2 * 18,
    );
    expect(nativeTitlebarContainerHeight({ x: 16, y: 18 })).toBeGreaterThan(
      COMPACT_TITLE_ROW_HEIGHT,
    );
    expect(NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT).toBeLessThanOrEqual(COMPACT_TITLE_ROW_HEIGHT);
  });

  it("constructs a window that resolves opaque without any vibrancy material", () => {
    expect(
      resolveWindowPresentation(system({ sidebarVibrancyMode: "off" })).browserWindow,
    ).not.toHaveProperty("vibrancy");
  });

  it("keeps an explicit native frame without macOS-only controls on non-macOS", () => {
    expect(resolveWindowPresentation(system({ platform: "linux" })).browserWindow).toEqual({
      backgroundColor: "#101013",
      frame: true,
    });
    expect(resolveWindowPresentation(system({ platform: "linux" }))).toMatchObject({
      interactiveTitlebarInset: 0,
    });
  });

  it.each([
    ["explicit opaque", { sidebarMaterial: "opaque" }],
    ["Reduce Transparency", { prefersReducedTransparency: true }],
    ["high contrast", { highContrast: true }],
    ["unsupported composition", { compositionSupported: false }],
    ["performance fallback", { performanceSafe: false }],
    ["non-macOS", { platform: "linux" }],
  ])("falls back to opaque for %s", (_name, override) => {
    expect(resolveWindowPresentation(system(override as never))).toMatchObject({
      material: "opaque",
      windowMaterial: null,
    });
  });
});

describe("window presentation controller", () => {
  it("stays opaque under nominal thermal state until validated renderer authority requests system", () => {
    expect(INITIAL_SIDEBAR_MATERIAL_PREFERENCE).toBe("opaque");
    let thermalListener:
      | ((details: { state: "nominal" | "fair" | "serious" | "critical" | "unknown" }) => void)
      | undefined;
    const powerMonitor: PowerMonitorPort = {
      getCurrentThermalState: () => "nominal",
      on: (_event, listener) => {
        thermalListener = listener;
      },
      off: vi.fn(),
    };
    const nativeTheme: NativeThemePort = {
      prefersReducedTransparency: false,
      shouldUseHighContrastColors: false,
      on: vi.fn(),
      off: vi.fn(),
    };
    const window = fakeWindow();
    const controller = createWindowPresentationController({
      window,
      nativeTheme,
      platform: "darwin",
      sidebarMaterial: INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
      sidebarVibrancyMode: "subtle",
      compositionSupported: true,
      nativeGlassAvailable: false,
      performanceSafe: false,
    });
    const stopThermal = observeThermalPerformance({
      platform: "darwin",
      powerMonitor,
      updatePerformanceSafe: (performanceSafe) => controller.update({ performanceSafe }),
    });

    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith(null);
    expect(window.publishResolvedMaterial).toHaveBeenLastCalledWith("opaque");
    expect(window.publishWindowMaterial).toHaveBeenLastCalledWith(null);

    controller.update({ sidebarMaterial: "system" });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith("sidebar");
    expect(window.publishWindowMaterial).toHaveBeenLastCalledWith("sidebar");

    controller.update({ sidebarMaterial: "opaque" });
    thermalListener?.({ state: "fair" });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith(null);
    expect(window.publishWindowMaterial).toHaveBeenLastCalledWith(null);

    stopThermal();
    controller.dispose();
  });

  it("refreshes mutable preference and performance inputs without overriding host constraints", () => {
    let listener: (() => void) | undefined;
    const nativeTheme: NativeThemePort = {
      prefersReducedTransparency: false,
      shouldUseHighContrastColors: false,
      on: vi.fn((_event, next) => {
        listener = next;
      }),
      off: vi.fn(),
    };
    const window = fakeWindow();

    const controller = createWindowPresentationController({
      window,
      nativeTheme,
      platform: "darwin",
      sidebarMaterial: "system",
      sidebarVibrancyMode: "subtle",
      compositionSupported: true,
      nativeGlassAvailable: false,
      performanceSafe: true,
    });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith("sidebar");
    expect(window.publishResolvedMaterial).toHaveBeenLastCalledWith("translucent");
    expect(window.publishWindowMaterial).toHaveBeenLastCalledWith("sidebar");

    controller.update({ sidebarMaterial: "opaque" });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith(null);
    expect(window.publishResolvedMaterial).toHaveBeenLastCalledWith("opaque");

    controller.update({ sidebarMaterial: "system", performanceSafe: false });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith(null);
    expect(window.publishResolvedMaterial).toHaveBeenLastCalledWith("opaque");

    controller.update({ performanceSafe: true });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith("sidebar");

    Object.assign(nativeTheme, { prefersReducedTransparency: true });
    listener?.();
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith(null);
    expect(window.publishResolvedMaterial).toHaveBeenLastCalledWith("opaque");
    expect(window.publishWindowMaterial).toHaveBeenLastCalledWith(null);

    controller.update({ sidebarMaterial: "system", performanceSafe: true });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith(null);

    controller.dispose();
    expect(nativeTheme.off).toHaveBeenCalledWith("updated", listener);
  });
});

describe("observeThermalPerformance", () => {
  it("maps nominal/fair to safe and serious/critical to opaque performance fallback", () => {
    let listener:
      | ((details: { state: "nominal" | "fair" | "serious" | "critical" | "unknown" }) => void)
      | undefined;
    const powerMonitor: PowerMonitorPort = {
      getCurrentThermalState: vi.fn(() => "fair" as const),
      on: vi.fn((_event, next) => {
        listener = next;
      }),
      off: vi.fn(),
    };
    const updatePerformanceSafe = vi.fn();

    const stop = observeThermalPerformance({
      platform: "darwin",
      powerMonitor,
      updatePerformanceSafe,
    });

    expect(updatePerformanceSafe).toHaveBeenLastCalledWith(true);
    listener?.({ state: "serious" });
    expect(updatePerformanceSafe).toHaveBeenLastCalledWith(false);
    listener?.({ state: "critical" });
    expect(updatePerformanceSafe).toHaveBeenLastCalledWith(false);
    listener?.({ state: "nominal" });
    expect(updatePerformanceSafe).toHaveBeenLastCalledWith(true);
    listener?.({ state: "fair" });
    expect(updatePerformanceSafe).toHaveBeenLastCalledWith(true);
    listener?.({ state: "unknown" });
    expect(updatePerformanceSafe).toHaveBeenLastCalledWith(false);

    stop();
    expect(powerMonitor.off).toHaveBeenCalledWith("thermal-state-change", listener);
  });

  it("starts a cool Mac's window without a thermal refusal, and a hot one with it", () => {
    const at = (state: "nominal" | "serious") => ({ getCurrentThermalState: () => state });
    expect(glassSafeAtStart("darwin", at("nominal"))).toBe(true);
    expect(glassSafeAtStart("darwin", at("serious"))).toBe(false);
    // Electron reports a thermal state only on macOS, so nothing else is held back by it.
    expect(glassSafeAtStart("win32", at("nominal"))).toBe(true);
    expect(glassSafeAtStart("linux", at("nominal"))).toBe(true);
  });
});

describe("why Glass is refused", () => {
  it.each([
    ["nothing in the way", {}, null],
    ["Linux", { platform: "linux" }, "unsupported-platform"],
    ["no composition", { compositionSupported: false }, "unsupported-platform"],
    ["Reduce transparency", { prefersReducedTransparency: true }, "reduced-transparency"],
    ["Increase contrast", { highContrast: true }, "increased-contrast"],
    ["thermal pressure", { performanceSafe: false }, "thermal-pressure"],
  ])("names the reason for %s", (_name, override, reason) => {
    expect(resolveGlassRefusal(system(override as never))).toBe(reason);
    expect(resolveWindowPresentation(system(override as never)).glassRefusal).toBe(reason);
  });

  it("names the refusal whatever the person chose, so Settings can say why", () => {
    expect(
      resolveWindowPresentation(system({ sidebarVibrancyMode: "off", performanceSafe: false }))
        .glassRefusal,
    ).toBe("thermal-pressure");
  });

  it("publishes the reason with the material and logs each change of the gate's inputs once", () => {
    const lines: string[] = [];
    const nativeTheme: NativeThemePort = {
      prefersReducedTransparency: false,
      shouldUseHighContrastColors: false,
      on: vi.fn(),
      off: vi.fn(),
    };
    const window = fakeWindow();
    const controller = createWindowPresentationController({
      window,
      nativeTheme,
      platform: "darwin",
      sidebarMaterial: "system",
      sidebarVibrancyMode: "strong",
      compositionSupported: true,
      nativeGlassAvailable: false,
      performanceSafe: false,
      report: (line) => lines.push(line),
    });
    expect(window.publishGlassRefusal).toHaveBeenLastCalledWith("thermal-pressure");
    controller.refresh();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("performanceSafe=false");
    expect(lines[0]).toContain("refused: thermal-pressure");

    controller.update({ performanceSafe: true });
    expect(window.publishGlassRefusal).toHaveBeenLastCalledWith(null);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("-> translucent");
  });

  it("describes every input the gate read and nothing else", () => {
    const line = describeGlassGate(system(), resolveWindowPresentation(system()));
    expect(line).toBe(
      "[octant] window glass gate: platform=darwin material=system mode=subtle composition=true nativeGlass=false performanceSafe=true reducedTransparency=false increasedContrast=false -> translucent sidebar",
    );
  });
});

describe("the thermal gate", () => {
  it("does not ask the system's rich-animation hint, which reads false over screen sharing", () => {
    const powerMonitor: PowerMonitorPort = {
      getCurrentThermalState: () => "nominal",
      on: vi.fn(),
      off: vi.fn(),
    };
    const lines: string[] = [];
    const updatePerformanceSafe = vi.fn();
    observeThermalPerformance({
      platform: "darwin",
      powerMonitor,
      updatePerformanceSafe,
      report: (line) => lines.push(line),
    });
    expect(updatePerformanceSafe).toHaveBeenLastCalledWith(true);
    expect(lines).toEqual(["[octant] window glass gate: thermalState=nominal"]);
  });
});

describe("sidebar vibrancy mode", () => {
  it("off disables the native system sidebar material", () => {
    const presentation = resolveWindowPresentation(system({ sidebarVibrancyMode: "off" }));
    expect(presentation).toMatchObject({ material: "opaque", windowMaterial: null });
  });

  it("subtle resolves vibrancy sidebar", () => {
    const presentation = resolveWindowPresentation(system({ sidebarVibrancyMode: "subtle" }));
    expect(presentation.windowMaterial).toBe("sidebar");
  });

  it("strong resolves vibrancy sidebar", () => {
    const presentation = resolveWindowPresentation(system({ sidebarVibrancyMode: "strong" }));
    expect(presentation.windowMaterial).toBe("sidebar");
  });

  it("reduced transparency forces vibrancy off regardless of mode", () => {
    const presentation = resolveWindowPresentation(
      system({ sidebarVibrancyMode: "strong", prefersReducedTransparency: true }),
    );
    expect(presentation.windowMaterial).toBeNull();
  });

  it("high contrast forces vibrancy off regardless of mode", () => {
    const presentation = resolveWindowPresentation(
      system({ sidebarVibrancyMode: "strong", highContrast: true }),
    );
    expect(presentation.windowMaterial).toBeNull();
  });

  it("Linux forces every window material off regardless of mode", () => {
    const presentation = resolveWindowPresentation(
      system({ platform: "linux", sidebarVibrancyMode: "strong" }),
    );
    expect(presentation.windowMaterial).toBeNull();
  });
});

describe("macOS 26 native glass", () => {
  it("draws NSGlassEffectView instead of sidebar vibrancy when the system has it", () => {
    const presentation = resolveWindowPresentation(system({ nativeGlassAvailable: true }));
    expect(presentation).toEqual({
      interactiveTitlebarInset: NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT,
      browserWindow: {
        backgroundColor: "#00000000",
        titleBarStyle: "hiddenInset",
        transparent: true,
      },
      material: "translucent",
      windowMaterial: "glass",
      glassRefusal: null,
    });
  });

  it("keeps sidebar vibrancy on a macOS without NSGlassEffectView", () => {
    expect(resolveWindowPresentation(system({ nativeGlassAvailable: false }))).toMatchObject({
      browserWindow: { vibrancy: "sidebar" },
      material: "translucent",
      windowMaterial: "sidebar",
    });
  });

  it.each([
    ["Glass Off", { sidebarVibrancyMode: "off" }, null],
    ["an opaque choice", { sidebarMaterial: "opaque" }, null],
    ["Reduce Transparency", { prefersReducedTransparency: true }, "reduced-transparency"],
    ["Increase Contrast", { highContrast: true }, "increased-contrast"],
    ["thermal pressure", { performanceSafe: false }, "thermal-pressure"],
  ])("goes opaque, never glass, for %s", (_name, override, refusal) => {
    const presentation = resolveWindowPresentation(
      system({ nativeGlassAvailable: true, ...(override as object) }),
    );
    expect(presentation).toMatchObject({
      material: "opaque",
      windowMaterial: null,
      glassRefusal: refusal,
    });
    expect(presentation.browserWindow).not.toHaveProperty("vibrancy");
  });

  it("falls back to sidebar vibrancy for the window's life when the glass will not attach", () => {
    const lines: string[] = [];
    const window = fakeWindow(false);
    const controller = createWindowPresentationController({
      window,
      nativeTheme: quietTheme(),
      platform: "darwin",
      sidebarMaterial: "system",
      sidebarVibrancyMode: "subtle",
      compositionSupported: true,
      nativeGlassAvailable: true,
      performanceSafe: true,
      report: (line) => lines.push(line),
    });
    expect(window.applyWindowMaterial.mock.calls.map(([material]) => material)).toEqual([
      "glass",
      "sidebar",
    ]);
    expect(window.publishWindowMaterial).toHaveBeenLastCalledWith("sidebar");
    expect(window.publishWindowMaterial).not.toHaveBeenCalledWith("glass");
    expect(window.publishResolvedMaterial).toHaveBeenLastCalledWith("translucent");
    expect(lines.at(-1)).toContain("nativeGlass=false");

    controller.update({ sidebarVibrancyMode: "strong" });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith("sidebar");
    expect(window.applyWindowMaterial).toHaveBeenCalledTimes(3);
    controller.dispose();
  });

  it("takes the glass away and puts it back as Reduce Transparency and Increase Contrast change", () => {
    const nativeTheme = quietTheme();
    const window = fakeWindow();
    const controller = createWindowPresentationController({
      window,
      nativeTheme,
      platform: "darwin",
      sidebarMaterial: "system",
      sidebarVibrancyMode: "subtle",
      compositionSupported: true,
      nativeGlassAvailable: true,
      performanceSafe: true,
    });
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith("glass");
    expect(window.publishWindowMaterial).toHaveBeenLastCalledWith("glass");

    Object.assign(nativeTheme, { prefersReducedTransparency: true });
    nativeTheme.fire();
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith(null);
    expect(window.publishWindowMaterial).toHaveBeenLastCalledWith(null);
    expect(window.publishGlassRefusal).toHaveBeenLastCalledWith("reduced-transparency");

    Object.assign(nativeTheme, { prefersReducedTransparency: false });
    nativeTheme.fire();
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith("glass");

    Object.assign(nativeTheme, { shouldUseHighContrastColors: true });
    nativeTheme.fire();
    expect(window.applyWindowMaterial).toHaveBeenLastCalledWith(null);
    expect(window.publishResolvedMaterial).toHaveBeenLastCalledWith("opaque");
    controller.dispose();
  });
});

describe("Windows 11 Mica", () => {
  const windows = (overrides: Partial<Parameters<typeof resolveWindowPresentation>[0]> = {}) =>
    system({ platform: "win32", ...overrides });

  it("uses Mica under Glass on Windows 11, from a framed window that starts opaque", () => {
    expect(resolveWindowPresentation(windows())).toEqual({
      interactiveTitlebarInset: 0,
      browserWindow: { backgroundColor: "#101013", frame: true },
      material: "translucent",
      windowMaterial: "mica",
      glassRefusal: null,
    });
  });

  it.each([
    ["transparency effects off", { prefersReducedTransparency: true }, "reduced-transparency"],
    ["a contrast theme", { highContrast: true }, "increased-contrast"],
    ["a Windows before 11 22H2", { compositionSupported: false }, "unsupported-platform"],
    ["Glass Off", { sidebarVibrancyMode: "off" }, null],
  ])("stays opaque #101013 with %s", (_name, override, refusal) => {
    expect(resolveWindowPresentation(windows(override as never))).toMatchObject({
      browserWindow: { backgroundColor: "#101013", frame: true },
      material: "opaque",
      windowMaterial: null,
      glassRefusal: refusal,
    });
  });

  it("never asks for NSGlassEffectView off macOS", () => {
    expect(resolveWindowPresentation(windows({ nativeGlassAvailable: true })).windowMaterial).toBe(
      "mica",
    );
  });

  it("starts with no thermal refusal, since Windows reports no thermal state", () => {
    const updatePerformanceSafe = vi.fn();
    observeThermalPerformance({
      platform: "win32",
      powerMonitor: { getCurrentThermalState: () => "unknown", on: vi.fn(), off: vi.fn() },
      updatePerformanceSafe,
    });
    expect(updatePerformanceSafe).toHaveBeenLastCalledWith(true);
  });
});

describe("Linux", () => {
  it("stays an opaque framed window with no simulated glass whatever is asked", () => {
    expect(
      resolveWindowPresentation(
        system({ platform: "linux", nativeGlassAvailable: true, sidebarVibrancyMode: "strong" }),
      ),
    ).toEqual({
      interactiveTitlebarInset: 0,
      browserWindow: { backgroundColor: "#101013", frame: true },
      material: "opaque",
      windowMaterial: null,
      glassRefusal: "unsupported-platform",
    });
  });
});

describe("which systems draw a native window material", () => {
  it.each([
    ["darwin", "25.0.0", true],
    ["win32", "10.0.22621", true],
    ["win32", "10.0.26100", true],
    ["win32", "10.0.22000", false],
    ["win32", "10.0.19045", false],
    ["win32", "not a version", false],
    ["linux", "6.8.0", false],
  ] as const)("%s %s → %s", (platform, release, supported) => {
    expect(nativeMaterialSupported(platform, release)).toBe(supported);
  });
});
