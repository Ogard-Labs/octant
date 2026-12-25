// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MOBILE_COPY } from "../copy";
import { ThemeProvider } from "../../design-system/theme";
import { DEFAULT_APPEARANCE, type AppearancePreferences } from "./AppearanceStore";

const state = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    preferences: {} as AppearancePreferences,
    setThemePresetId: vi.fn(async () => undefined),
    saveCustomTheme: vi.fn(async () => undefined),
    selectCustomTheme: vi.fn(async () => undefined),
    deleteCustomTheme: vi.fn(async () => undefined),
    setSurfaceStyle: vi.fn(async () => undefined),
    setAccentStyle: vi.fn(async () => undefined),
    setColorSchemePreference: vi.fn(async () => undefined),
    setPicture: vi.fn(async () => undefined),
    setEffect: vi.fn(async () => undefined),
  };
});

vi.mock("react-native", async () => vi.importActual<Record<string, unknown>>("react-native-web"));
vi.mock("expo-image-picker", () => ({}));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("expo-gl", () => ({ GLView: () => null }));
vi.mock("expo-asset", () => ({ Asset: { fromModule: () => ({}), fromURI: () => ({}) } }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/groundPrint")),
}));
vi.mock("./AppearanceContext", () => ({
  useAppearance: () => ({
    preferences: state.preferences,
    ready: true,
    setThemePresetId: state.setThemePresetId,
    saveCustomTheme: state.saveCustomTheme,
    selectCustomTheme: state.selectCustomTheme,
    deleteCustomTheme: state.deleteCustomTheme,
    setSurfaceStyle: state.setSurfaceStyle,
    setAccentStyle: state.setAccentStyle,
    setColorSchemePreference: state.setColorSchemePreference,
    setPicture: state.setPicture,
    setEffect: state.setEffect,
    setCustomBackground: vi.fn(async () => undefined),
    clearCustomBackground: vi.fn(async () => undefined),
    setThreadArrangement: vi.fn(),
    setHiddenActivity: vi.fn(),
    setThreadDensity: vi.fn(),
    setNavigation: vi.fn(),
    setThemeSource: vi.fn(async () => undefined),
  }),
  useOptionalAppearance: () => ({
    preferences: state.preferences,
  }),
}));
vi.mock("./PairedTheme", () => ({
  ThemeSourceSection: () => null,
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: {
    readonly visible: boolean;
    readonly testID?: string;
    readonly children?: ReactNode;
  }) =>
    props.visible ? createElement("div", { "data-testid": props.testID }, props.children) : null,
}));
vi.mock("../ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    readonly selected: string;
    readonly testID?: string;
    readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  }) =>
    createElement(
      "div",
      { "data-testid": props.testID, "data-selected": props.selected },
      props.options.map((option) => option.label).join("|"),
    ),
}));

import { AppearanceBackgroundPanel } from "./AppearanceBackgroundPanel";

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  vi.clearAllMocks();
});

function renderPanel(options: {
  readonly preferences?: Partial<AppearancePreferences>;
  readonly reduceTransparency?: boolean;
  readonly increasedContrast?: boolean;
  readonly children?: ReactNode;
}) {
  state.preferences = { ...DEFAULT_APPEARANCE, ...options.preferences };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        surfaceStyle: state.preferences.surfaceStyle,
        accentStyle: state.preferences.accentStyle,
        themePresetId: state.preferences.themePresetId ?? "system",
        reduceTransparencyOverride: options.reduceTransparency,
        increasedContrastOverride: options.increasedContrast,
        children: options.children ?? createElement(AppearanceBackgroundPanel),
      }),
    );
  });
  return host;
}

describe("AppearanceBackgroundPanel", () => {
  it("renders local theme presets and persists the selected preset", () => {
    const host = renderPanel({});
    expect(host.querySelector('[data-testid="mobile-appearance-preset-row"]')).not.toBeNull();
    expect(
      host.querySelector('[data-testid="mobile-appearance-preset-system-check"]'),
    ).not.toBeNull();

    const ink = host.querySelector<HTMLElement>('[data-testid="mobile-appearance-preset-ink"]');
    expect(ink).not.toBeNull();
    act(() => {
      ink?.click();
    });
    expect(state.setThemePresetId).toHaveBeenCalledWith("ink");
    host.remove();
  });

  it("hides the local preset strip while following a paired computer's palette", () => {
    const host = renderPanel({ preferences: { themeSource: "pairing-1" } });
    expect(host.querySelector('[data-testid="mobile-appearance-preset-row"]')).toBeNull();
    host.remove();
  });

  it("explains Reduce Transparency and Increase Contrast overrides clearly", () => {
    const reduced = renderPanel({ reduceTransparency: true });
    expect(reduced.textContent).toContain(MOBILE_COPY.surfaceReduceTransparencyHelp);
    expect(
      reduced
        .querySelector('[data-testid="mobile-appearance-surface-row"]')
        ?.getAttribute("data-selected"),
    ).toBe("flat");
    reduced.remove();

    const hc = renderPanel({ increasedContrast: true });
    expect(hc.textContent).toContain(MOBILE_COPY.surfaceIncreasedContrastHelp);
    expect(hc.textContent).toContain(MOBILE_COPY.themePresetIncreasedContrastHelp);
    expect(hc.textContent).toContain(MOBILE_COPY.accentIncreasedContrastHelp);
    expect(hc.textContent).toContain(MOBILE_COPY.backgroundIncreasedContrastHelp);
    expect(
      hc
        .querySelector('[data-testid="mobile-appearance-accent-row"]')
        ?.getAttribute("data-selected"),
    ).toBe("mono");
    hc.remove();
  });

  it("opens the Theme Studio, lets users pick colors, patterns, and effects, and saves a custom theme", async () => {
    const host = renderPanel({});
    expect(host.querySelector('[data-testid="mobile-appearance-preset-aurora"]')).not.toBeNull();
    expect(
      host.querySelector('[data-testid="mobile-appearance-picture-pattern-mesh"]'),
    ).not.toBeNull();
    expect(host.querySelector('[data-testid="mobile-appearance-effect-halftone"]')).not.toBeNull();

    const createBtn = host.querySelector<HTMLElement>(
      '[data-testid="mobile-appearance-create-theme"]',
    );
    expect(createBtn).not.toBeNull();
    act(() => {
      createBtn?.click();
    });
    expect(host.querySelector('[data-testid="mobile-theme-builder-sheet"]')).not.toBeNull();

    act(() => {
      host.querySelector<HTMLElement>('[data-testid="mobile-theme-builder-tone-plum"]')?.click();
      host.querySelector<HTMLElement>('[data-testid="mobile-theme-builder-accent-pink"]')?.click();
      host
        .querySelector<HTMLElement>('[data-testid="mobile-theme-builder-pattern-pattern-topo"]')
        ?.click();
      host
        .querySelector<HTMLElement>('[data-testid="mobile-theme-builder-effect-halftone"]')
        ?.click();
    });
    await act(async () => {
      host.querySelector<HTMLElement>('[data-testid="mobile-theme-builder-save"]')?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(state.saveCustomTheme).toHaveBeenCalledTimes(1);
    expect(state.saveCustomTheme).toHaveBeenCalledWith(
      expect.objectContaining({
        surfaceTone: "plum",
        accent: "pink",
        picture: "pattern-topo",
        effect: expect.objectContaining({ kind: "halftone" }),
      }),
    );
    host.remove();
  });

  it("applies the Horizon monochrome signature look while keeping carbon/grey presets palette-only", async () => {
    const host = renderPanel({});
    expect(host.querySelector('[data-testid="mobile-appearance-preset-horizon"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="mobile-appearance-preset-carbon"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="mobile-appearance-preset-graphite"]')).not.toBeNull();
    expect(
      host.querySelector('[data-testid="mobile-appearance-picture-pattern-horizon"]'),
    ).not.toBeNull();

    await act(async () => {
      host.querySelector<HTMLElement>('[data-testid="mobile-appearance-preset-carbon"]')?.click();
      await Promise.resolve();
    });
    expect(state.setThemePresetId).toHaveBeenCalledWith("carbon");

    await act(async () => {
      host.querySelector<HTMLElement>('[data-testid="mobile-appearance-preset-horizon"]')?.click();
      await Promise.resolve();
    });
    expect(state.setThemePresetId).toHaveBeenCalledWith(
      "horizon",
      expect.objectContaining({
        picture: "pattern-horizon",
        effect: expect.objectContaining({ kind: "none" }),
      }),
    );
    host.remove();
  });
});
