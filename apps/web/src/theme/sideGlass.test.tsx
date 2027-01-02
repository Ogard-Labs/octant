import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { resolveAppBackground } from "@octant/domain";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppBackdrop } from "./AppBackdrop";
import type { Frosted } from "./frost";
import { showSideGlass, useSideGlass } from "./sideGlass";
import {
  sidePanelCoat,
  ThemeSettingsProvider,
  useEditorColorProjection,
} from "./ThemeSettingsProvider";

/** jsdom draws no picture, so the landscape hands over the frost of a night sea at once. */
vi.mock("./landscapePrint", () => ({
  fillWithLandscape: (
    _canvas: HTMLCanvasElement,
    _landscape: unknown,
    _effect: unknown,
    options: { readonly onFrost?: (frost: Frosted) => void },
  ) => {
    options.onFrost?.({
      url: "data:image/png;base64,",
      tones: [36, 37, 62, 64],
      extremes: ["#082438", "#134562"],
    });
    return { move: () => undefined, stop: () => undefined };
  },
}));

const root = document.documentElement;
const written = (name: string) => root.style.getPropertyValue(name);
const GLASS = { coat: 50, ground: "#102a3a", inks: { "text-muted": "#9e9ea2" } };

afterEach(cleanup);

describe("what the document is told of the side panels", () => {
  it("says how thick they are, what they come to and every ink on them, until it is taken away", () => {
    const { result } = renderHook(() => useSideGlass());
    expect(result.current).toBeUndefined();
    let takeAway = () => undefined as void;
    act(() => {
      takeAway = showSideGlass(GLASS, "dark");
    });
    expect(written("--octant-side-veil")).toBe("50%");
    expect(written("--octant-side-tone")).toBe("#102a3a");
    expect(written("--octant-side-text-muted")).toBe("#9e9ea2");
    expect(root).toHaveAttribute("data-octant-side-glass", "true");
    expect(result.current).toEqual({ mode: "dark", ground: "#102a3a" });
    act(takeAway);
    expect(root.style.cssText).not.toContain("--octant-side-");
    expect(root).not.toHaveAttribute("data-octant-side-glass");
    expect(result.current).toBeUndefined();
  });

  it("says only that they are whole where nothing shows through, so they keep the theme's own inks", () => {
    const takeAway = showSideGlass({ ...GLASS, coat: 100 }, "dark");
    expect(written("--octant-side-veil")).toBe("100%");
    expect(written("--octant-side-text-muted")).toBe("");
    expect(root).not.toHaveAttribute("data-octant-side-glass");
    takeAway();
    expect(written("--octant-side-veil")).toBe("");
  });
});

describe("how much of the sidebar's tone Glass lays over a picture", () => {
  it.each(["light", "dark"] as const)(
    "is half of it where the %s slider rests, and goes the slider's own way to both ends",
    (mode) => {
      expect(sidePanelCoat(mode, "subtle")).toBe(50);
      expect(sidePanelCoat(mode, "subtle", 90)).toBe(90);
      expect(sidePanelCoat(mode, "subtle", 45)).toBe(30);
      // A saved amount under the floor is the floor's.
      expect(sidePanelCoat(mode, "subtle", 8)).toBe(30);
      const coats = [90, 80, 70, 60, 50, 45].map((tint) => sidePanelCoat(mode, "subtle", tint));
      expect(coats).toEqual(coats.toSorted((a, b) => b - a));
      expect(new Set(coats).size).toBe(coats.length);
      // The stronger glass a person had before the slider is thinner than the usual one.
      expect(sidePanelCoat(mode, "strong")).toBeLessThan(50);
      expect(sidePanelCoat(mode, "off")).toBe(100);
      expect(sidePanelCoat(mode, "off", 45)).toBe(100);
    },
  );
});

describe("the panels beside the stage over the ground", () => {
  const scenery = resolveAppBackground(DEFAULT_THEME_SETTINGS);
  const burst = resolveAppBackground({
    ...DEFAULT_THEME_SETTINGS,
    appBackground: { ...DEFAULT_THEME_SETTINGS.appBackground, kind: "pixels", scene: "burst" },
  });
  let comment = "";
  function Code() {
    comment = useEditorColorProjection().codeComment;
    return null;
  }
  const show = (props: Partial<ComponentProps<typeof AppBackdrop>>) => (
    <ThemeSettingsProvider
      rememberMode={false}
      settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark" }}
    >
      <AppBackdrop fetcher={vi.fn()} placement="shell" resolved={scenery} {...props} />
      <Code />
    </ThemeSettingsProvider>
  );

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("are glass over scenery behind everything, as thin as the person has it, and their code reads there", async () => {
    const { rerender, unmount } = render(show({ placement: "sample" }));
    expect(root).not.toHaveAttribute("data-octant-side-glass");
    const onThePage = comment;
    rerender(show({}));
    await waitFor(() => expect(written("--octant-side-veil")).toBe("50%"));
    expect(root).toHaveAttribute("data-octant-side-glass", "true");
    await waitFor(() => expect(comment).not.toBe(onThePage));
    rerender(show({ tint: 90 }));
    expect(written("--octant-side-veil")).toBe("90%");
    rerender(show({ glass: "off", tint: 45 }));
    expect(written("--octant-side-veil")).toBe("100%");
    expect(root).not.toHaveAttribute("data-octant-side-glass");
    await waitFor(() => expect(comment).toBe(onThePage));
    unmount();
    expect(written("--octant-side-veil")).toBe("");
  });

  it("keep the stylesheet's dense coat over what is drawn in the theme's own ink, and are whole with Glass off", () => {
    const { rerender } = render(show({ resolved: burst }));
    expect(written("--octant-side-veil")).toBe("");
    expect(root).not.toHaveAttribute("data-octant-side-glass");
    rerender(show({ resolved: burst, glass: "off" }));
    expect(written("--octant-side-veil")).toBe("100%");
  });
});
