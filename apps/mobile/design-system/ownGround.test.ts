// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_THEME_SETTINGS, decodeThemeSettings } from "@octant/contracts/theme";
import { expect, it, vi } from "vitest";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));

import { OwnGround, PairedPalette, ThemeProvider, useTheme, type ThemeContextValue } from "./theme";
import { colorsForScheme } from "./tokens";

type Ground = Parameters<typeof useTheme>[0];

function read(input: {
  readonly ground?: Ground;
  readonly increasedContrast?: boolean;
  readonly reduceTransparency?: boolean;
  readonly around?: (child: ReactNode) => ReactNode;
}): ThemeContextValue {
  let theme: ThemeContextValue | undefined;
  function Reads() {
    theme = useTheme(input.ground);
    return null;
  }
  const child = createElement(Reads);
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        backgroundPicture: "landscape-ridges",
        increasedContrastOverride: input.increasedContrast ?? false,
        reduceTransparencyOverride: input.reduceTransparency ?? false,
        children: input.around?.(child) ?? child,
      }),
    ),
  );
  act(() => root.unmount());
  if (theme === undefined) throw new Error("Nothing read the theme.");
  return theme;
}

const bare = colorsForScheme("dark");

it("gives a page the landscape's tones, and what stands on a ground of its own the theme's", () => {
  const page = read({});
  expect(page.landscape?.kind).toBe("ridges");
  expect(page.sheet.length).toBeGreaterThan(1);
  expect(page.colors.surfaceSolid).not.toBe(bare.surfaceSolid);
  const around = (child: ReactNode) => createElement(OwnGround, null, child);
  for (const own of [read({ ground: "sheet" }), read({ around })]) {
    expect(own.colors).toEqual(bare);
    expect(own.landscape).toBeUndefined();
    expect(own.sheet).toEqual([bare.canvas]);
    // All that is not about the ground is the page's own.
    expect(own.background).toBe(page.background);
    expect(own.scheme).toBe(page.scheme);
  }
});

it("paints both grounds in a computer's theme", () => {
  const settings = decodeThemeSettings({ ...DEFAULT_THEME_SETTINGS, darkPresetId: "moss" });
  const around = (child: ReactNode) => createElement(PairedPalette, { settings, children: child });
  const moss = colorsForScheme("dark", "colour", settings);
  expect(read({ around }).landscape?.page).toBe(moss.canvas);
  expect(read({ around, ground: "sheet" }).colors.surfaceSolid).toBe(moss.surfaceSolid);
});

it("turns the landscape off with increased contrast, and keeps it off the text with less see-through", () => {
  expect(read({ increasedContrast: true })).toMatchObject({ landscape: undefined });
  expect(read({ increasedContrast: true }).sheet).toHaveLength(1);
  const calm = read({ reduceTransparency: true });
  expect(calm.landscape?.kind).toBe("ridges");
  expect(calm.sheet).toEqual([calm.colors.canvas]);
});
