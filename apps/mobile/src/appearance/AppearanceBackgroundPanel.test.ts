// @vitest-environment jsdom
import { act, createElement, type ContextType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MOBILE_COPY } from "../copy";
import { ThemeProvider } from "../../design-system/theme";
import {
  DEFAULT_APPEARANCE,
  MAX_CUSTOM_THEMES,
  parseAppearancePreferences,
  type AppearancePreferences,
} from "./AppearanceStore";
import { BACKGROUND_OPTIONS } from "./lookOptions";
import type { MobileCustomTheme } from "../../design-system";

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
    pickPhoto: vi.fn(async () => ({ granted: false })),
    clearCustomBackground: vi.fn(async () => undefined),
  };
});

vi.mock("react-native", async () => vi.importActual<Record<string, unknown>>("react-native-web"));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: state.pickPhoto,
}));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("expo-gl", () => ({ GLView: () => null }));
vi.mock("expo-asset", () => ({ Asset: { fromModule: () => ({}), fromURI: () => ({}) } }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/groundPrint")),
  pictureSource: () => undefined,
  Ground: (props: {
    readonly picture: string;
    readonly effect: { readonly kind: string };
    readonly look: { readonly scheme: string };
  }) =>
    createElement("div", {
      "data-testid": "preview-ground",
      "data-drawn": `${props.picture} ${props.effect.kind} ${props.look.scheme}`,
    }),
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
    clearCustomBackground: state.clearCustomBackground,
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
vi.mock("./customThemeDraft", { spy: true });
vi.mock("../../design-system/landscape", { spy: true });
vi.mock("./PairedTheme", () => ({
  ThemeSourceSection: () => createElement("section", { "data-testid": "theme-source" }),
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: {
    readonly visible: boolean;
    readonly testID?: string;
    readonly children?: ReactNode;
    readonly onClose: () => void;
    readonly onCloseRequest?: (close: () => void) => void;
  }) =>
    props.visible
      ? createElement(
          "div",
          { "data-testid": props.testID },
          createElement("button", {
            "data-testid": "sheet-close",
            onClick: () =>
              props.onCloseRequest === undefined
                ? props.onClose()
                : props.onCloseRequest(props.onClose),
          }),
          props.children,
        )
      : null,
}));
vi.mock("../ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    readonly selected: string;
    readonly testID?: string;
    readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
    readonly onSelect: (id: string) => void;
    readonly optionTestID?: (id: string) => string;
  }) =>
    createElement(
      "div",
      { "data-testid": props.testID, "data-selected": props.selected },
      props.options.map((option, index) =>
        createElement(
          "span",
          {
            "data-testid": props.optionTestID?.(option.id),
            key: option.id,
            onClick: () => props.onSelect(option.id),
          },
          `${index === 0 ? "" : "|"}${option.label}`,
        ),
      ),
    ),
}));

import { landscapeSample } from "../../design-system/landscape";
import { TextSizesContext, USUAL_TEXT_SIZES } from "../ui/textSizes";
import { AppearanceBackgroundPanel } from "./AppearanceBackgroundPanel";
import { customThemeGrounds } from "./customThemeDraft";
import { ThemeEditorSlot } from "./themeEditor";

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const mine: MobileCustomTheme = {
  id: "mine",
  name: "Night shift",
  surfaceTone: "plum",
  accent: "pink",
  tintStrength: "rich",
  surfaceStyle: "glass",
  picture: "pattern-waves",
  effect: { kind: "halftone", cell: 5, levels: 4 },
};

function renderPanel(options: {
  readonly preferences?: Partial<AppearancePreferences>;
  readonly reduceTransparency?: boolean;
  readonly increasedContrast?: boolean;
  /** Kept above the page, as the app keeps it. */
  readonly editor?: ContextType<typeof ThemeEditorSlot>;
  readonly sample?: boolean;
  readonly onOpenText?: () => void;
  /** How much larger than usual the person reads. */
  readonly textSize?: number;
}) {
  state.preferences = { ...DEFAULT_APPEARANCE, ...options.preferences };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const render = (preference: "light" | "dark") =>
    act(() => {
      root.render(
        createElement(ThemeProvider, {
          preference,
          surfaceStyle: state.preferences.surfaceStyle,
          accentStyle: state.preferences.accentStyle,
          themePresetId: state.preferences.themePresetId ?? "system",
          reduceTransparencyOverride: options.reduceTransparency,
          increasedContrastOverride: options.increasedContrast,
          children: createElement(
            TextSizesContext.Provider,
            { value: { ...USUAL_TEXT_SIZES, interface: options.textSize ?? 1 } },
            createElement(
              ThemeEditorSlot.Provider,
              { value: options.editor },
              createElement(AppearanceBackgroundPanel, {
                sample: options.sample === true,
                onOpenText: options.onOpenText,
              }),
            ),
          ),
        }),
      );
    });
  render("dark");
  const find = (testID: string) => host.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
  const press = async (...testIDs: ReadonlyArray<string>) => {
    for (const testID of testIDs) {
      const target = find(testID);
      expect(target, testID).not.toBeNull();
      await act(async () => {
        target?.click();
        await Promise.resolve();
      });
    }
  };
  return { host, find, press, render };
}

const shownThemes = (host: HTMLElement) =>
  [...host.querySelectorAll('[data-testid^="mobile-appearance-preset-"]')].filter(
    (element) => element.getAttribute("role") === "radio",
  );

describe("the Appearance page", () => {
  it("offers the demo themes, but no photo to leave behind and no computer to follow", () => {
    const { find } = renderPanel({ sample: true });
    expect(shownThemes(document.body).length).toBeGreaterThan(0);
    expect(find("mobile-appearance-picture-custom")).toBeNull();
    expect(find("theme-source")).toBeNull();

    const own = renderPanel({});
    expect(own.find("mobile-appearance-picture-custom")).not.toBeNull();
    expect(own.find("theme-source")).not.toBeNull();
  });

  it("draws a landscape's tile as wide as large text makes it, so none of it is cut off", () => {
    const widths = () =>
      new Set(
        vi
          .mocked(landscapeSample)
          .mock.calls.map(([, { height, width }]) => [width, height].join()),
      );
    renderPanel({});
    expect([...widths()]).toEqual(["84,48"]);

    vi.mocked(landscapeSample).mockClear();
    renderPanel({ textSize: 2 });
    expect([...widths()]).toEqual(["144,48"]);
  });

  it("remembers every background it offers after a restart", async () => {
    const { press } = renderPanel({});
    for (const { id } of BACKGROUND_OPTIONS) {
      await press(`mobile-appearance-picture-${id}`);
      expect(state.setPicture).toHaveBeenLastCalledWith(id);
      const saved = JSON.stringify({ picture: id, knowsLandscapes: true });
      expect(parseAppearancePreferences(saved).picture).toBe(id);
    }
  });

  it("links the current interface size and hides effects without a picture", async () => {
    const onOpenText = vi.fn();
    const { find, press } = renderPanel({ preferences: { picture: "plain" }, onOpenText });
    expect(find("mobile-appearance-text-size")?.textContent).toContain("100%");
    expect(find("mobile-text-size-interface")).toBeNull();
    await press("mobile-appearance-text-size");
    expect(onOpenText).toHaveBeenCalledOnce();
    expect(find("mobile-appearance-effect-halftone")).toBeNull();
    await press("mobile-appearance-create-theme");
    expect(find("mobile-theme-builder-effect-halftone")).toBeNull();
    await press("mobile-theme-builder-pattern-pattern-grid");
    expect(find("mobile-theme-builder-effect-halftone")).not.toBeNull();

    const pattern = renderPanel({ preferences: { picture: "pattern-grid" } });
    expect(pattern.find("mobile-appearance-effect-halftone")).not.toBeNull();
    expect(pattern.find("mobile-appearance-dots-row")).toBeNull();
  });

  it("offers the size of a landscape's dots where a picture has its effects", async () => {
    const { find, press } = renderPanel({
      preferences: { effect: { kind: "dither", cell: 3, levels: 6 } },
    });
    expect(find("mobile-appearance-picture-landscape-ridges-check")).not.toBeNull();
    expect(find("mobile-appearance-effect-halftone")).toBeNull();
    const dots = find("mobile-appearance-dots-row");
    expect(dots?.textContent).toBe("Fine|Medium|Coarse");
    expect(dots?.getAttribute("data-selected")).toBe("fine");
    // The rest of the effect is kept for the background that has one.
    await press("mobile-appearance-dots-coarse");
    expect(state.setEffect).toHaveBeenCalledWith({ kind: "dither", cell: 6, levels: 6 });

    await press("mobile-appearance-create-theme");
    expect(find("mobile-theme-builder-dots-row")).not.toBeNull();
    expect(find("mobile-theme-builder-effect-halftone")).toBeNull();
  });

  it("puts light and dark first and shows a dozen themes, with the rest behind See all", async () => {
    const { host, find, press } = renderPanel({});
    const titles = [...host.querySelectorAll("h1,h2,h3,[role=heading]")].map(
      (element) => element.textContent,
    );
    expect(titles[0]).toBe(MOBILE_COPY.appearanceModeSectionTitle);
    expect(titles.indexOf(MOBILE_COPY.themePresetSectionTitle)).toBeLessThan(
      titles.indexOf(MOBILE_COPY.backgroundSectionTitle),
    );
    expect(shownThemes(host)).toHaveLength(12);
    expect(find("mobile-appearance-preset-system-check")).not.toBeNull();
    expect(find("mobile-appearance-preset-carbon")).toBeNull();

    await press("mobile-appearance-themes-all", "mobile-appearance-preset-carbon");
    expect(shownThemes(host).length).toBe(29);
    expect(state.setThemePresetId).toHaveBeenCalledWith("carbon");
  });

  it("keeps the theme in use in sight when it is not among the first of its kind", () => {
    const { find } = renderPanel({ preferences: { themePresetId: "carbon" } });
    expect(find("mobile-appearance-preset-carbon-check")).not.toBeNull();
  });

  it("hides the phone's own themes while it follows a paired computer's palette", () => {
    const { find } = renderPanel({ preferences: { themeSource: "pairing-1" } });
    expect(find("mobile-appearance-preset-row")).toBeNull();
  });

  it("explains Reduce Transparency and Increase Contrast overrides clearly", () => {
    const reduced = renderPanel({ reduceTransparency: true });
    expect(reduced.host.textContent).toContain(MOBILE_COPY.surfaceReduceTransparencyHelp);
    expect(reduced.find("mobile-appearance-surface-row")?.getAttribute("data-selected")).toBe(
      "flat",
    );

    const hc = renderPanel({ increasedContrast: true });
    for (const help of [
      MOBILE_COPY.surfaceIncreasedContrastHelp,
      MOBILE_COPY.themePresetIncreasedContrastHelp,
      MOBILE_COPY.accentIncreasedContrastHelp,
      MOBILE_COPY.backgroundIncreasedContrastHelp,
    ])
      expect(hc.host.textContent).toContain(help);
    expect(hc.find("mobile-appearance-accent-row")?.getAttribute("data-selected")).toBe("mono");
  });

  it("goes back to the photo already kept, and asks for one only when there is none", async () => {
    const without = renderPanel({});
    await without.press("mobile-appearance-picture-custom");
    expect(state.pickPhoto).toHaveBeenCalledTimes(1);
    expect(without.find("mobile-appearance-clear-image")).toBeNull();

    const kept = renderPanel({
      preferences: { picture: "pattern-dots", customImageUri: "file:///photo.jpg" },
    });
    await kept.press("mobile-appearance-picture-custom");
    expect(state.setPicture).toHaveBeenCalledWith("custom");
    expect(state.pickPhoto).toHaveBeenCalledTimes(1);
    expect(kept.find("mobile-appearance-clear-image")).not.toBeNull();
  });

  it("says so when the theme in use has been changed", () => {
    const look = { picture: mine.picture, effect: mine.effect, surfaceStyle: mine.surfaceStyle };
    const saved = { ...look, customThemes: [mine], activeCustomThemeId: mine.id };
    expect(renderPanel({ preferences: saved }).host.textContent).not.toContain(
      MOBILE_COPY.themeChangedHelp(mine.name),
    );
    expect(
      renderPanel({ preferences: { ...saved, picture: "pattern-dots" } }).host.textContent,
    ).toContain(MOBILE_COPY.themeChangedHelp(mine.name));
  });

  it("offers no new theme when the phone holds all it can", async () => {
    const customThemes = Array.from({ length: MAX_CUSTOM_THEMES }, (_, index) => ({
      ...mine,
      id: `theme-${index}`,
    }));
    const { find, host } = renderPanel({ preferences: { customThemes } });
    expect(host.textContent).toContain(MOBILE_COPY.themeLimitReached(MAX_CUSTOM_THEMES));
    act(() => find("mobile-appearance-create-theme")?.click());
    expect(find("mobile-theme-builder-sheet")).toBeNull();
  });
});

describe("the theme editor", () => {
  const editing = {
    preferences: { ...mine, customThemes: [mine], activeCustomThemeId: mine.id },
  } as const;

  it("shows the real background while a theme is made, and saves what was chosen", async () => {
    const { find, press } = renderPanel({});
    await press(
      "mobile-appearance-create-theme",
      "mobile-theme-builder-tone-plum",
      "mobile-theme-builder-accent-pink",
      "mobile-theme-builder-pattern-pattern-topo",
      "mobile-theme-builder-effect-halftone",
    );
    expect(find("preview-ground")?.getAttribute("data-drawn")).toBe("pattern-topo halftone dark");
    const phone = find("mobile-theme-preview-phone");
    expect(phone?.textContent).toContain("Release notes");
    expect(phone?.textContent).toContain("Working");
    expect(phone?.textContent).toContain("I found three changes");
    await press("mobile-theme-builder-preview-size");
    expect(find("mobile-theme-preview-wide")).not.toBeNull();
    expect(find("mobile-theme-builder-preview-size")?.textContent).toContain("Phone");
    expect(find("mobile-theme-preview-phone")).toBeNull();
    await press("mobile-theme-builder-preview-size");
    expect(find("mobile-theme-preview-phone")).not.toBeNull();
    await press("mobile-theme-builder-save");
    expect(state.saveCustomTheme).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Velvet Magenta",
        surfaceTone: "plum",
        accent: "pink",
        picture: "pattern-topo",
        effect: expect.objectContaining({ kind: "halftone" }),
      }),
    );
    expect(find("mobile-theme-builder-sheet")).toBeNull();
  });

  it("works the colours out for another colour, and not for each letter of the name", async () => {
    const { find, press } = renderPanel({});
    await press("mobile-appearance-create-theme");
    const worked = vi.mocked(customThemeGrounds).mock.calls.length;
    const name = find("mobile-theme-builder-name") as HTMLInputElement;
    const write = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      write?.call(name, "Dusk");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(find("mobile-theme-builder-preview")?.getAttribute("aria-label")).toContain("Dusk");
    expect(customThemeGrounds).toHaveBeenCalledTimes(worked);
    await press("mobile-theme-builder-tone-plum");
    expect(customThemeGrounds).toHaveBeenCalledTimes(worked + 1);
  });

  it("keeps an unsaved theme when the phone turns light or dark", async () => {
    const { find, press, render } = renderPanel({});
    await press("mobile-appearance-create-theme", "mobile-theme-builder-pattern-pattern-grid");
    render("light");
    render("dark");
    expect(find("mobile-theme-builder-pattern-pattern-grid-check")).not.toBeNull();
  });

  it("keeps an unsaved theme when turning the phone draws the page again", async () => {
    const editor = { current: undefined };
    const upright = renderPanel({ editor });
    await upright.press(
      "mobile-appearance-create-theme",
      "mobile-theme-builder-pattern-pattern-grid",
    );
    act(() => roots.pop()?.unmount());

    const turned = renderPanel({ editor });
    expect(turned.find("mobile-theme-builder-pattern-pattern-grid-check")).not.toBeNull();
    await turned.press("mobile-theme-builder-save");
    act(() => roots.pop()?.unmount());
    expect(renderPanel({ editor }).find("mobile-theme-builder-sheet")).toBeNull();
  });

  it("asks before it drops changes, and closes at once when there are none", async () => {
    const { find, press } = renderPanel(editing);
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await press("mobile-appearance-edit-theme", "sheet-close");
    expect(ask).not.toHaveBeenCalled();
    expect(find("mobile-theme-builder-sheet")).toBeNull();

    await press("mobile-appearance-edit-theme", "mobile-theme-builder-tone-ocean", "sheet-close");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(find("mobile-theme-builder-tone-ocean")).not.toBeNull();
    ask.mockReturnValue(true);
    await press("sheet-close");
    expect(find("mobile-theme-builder-sheet")).toBeNull();
  });

  it("deletes a theme only after the person confirms it", async () => {
    const { press } = renderPanel(editing);
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await press("mobile-appearance-edit-theme", "mobile-theme-builder-delete");
    expect(ask.mock.calls[0]?.[0]).toContain(MOBILE_COPY.themeDeleteAsk(mine.name));
    expect(state.deleteCustomTheme).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    await press("mobile-theme-builder-delete");
    expect(state.deleteCustomTheme).toHaveBeenCalledWith(mine.id);
  });
});
