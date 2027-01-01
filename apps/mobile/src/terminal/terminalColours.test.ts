// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_THEME_SETTINGS, decodeThemeSettings } from "@octant/contracts/theme";
import { contrastRatio } from "@octant/theme/color";
import { resolveEffectiveTokens } from "@octant/theme/fallback";
import {
  resolveTerminalColorProjection,
  type TerminalColorProjection,
} from "@octant/theme/terminal-colors";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));

import { PairedPalette, ThemeProvider, useTerminalColors } from "../../design-system/theme";
import type { MobileThemePresetId } from "../../design-system/themeTypes";
import {
  colorsForScheme,
  MOBILE_THEME_PRESETS,
  terminalColorsForScheme,
} from "../../design-system/tokens";
import { terminalHits, terminalRunColours } from "./terminalColours";

function drawn(input: {
  readonly increasedContrast?: boolean;
  readonly around?: (child: ReactNode) => ReactNode;
}): TerminalColorProjection {
  let seen: TerminalColorProjection | undefined;
  function Reads() {
    seen = useTerminalColors();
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
        reduceTransparencyOverride: false,
        children: input.around?.(child) ?? child,
      }),
    ),
  );
  act(() => root.unmount());
  if (seen === undefined) throw new Error("Nothing read the terminal's colours.");
  return seen;
}

describe("a terminal's colours", () => {
  it("are the desktop terminal's for the theme that is shown, on the phone's own well", () => {
    const settings = decodeThemeSettings({ ...DEFAULT_THEME_SETTINGS, darkPresetId: "moss" });
    const desktop = resolveTerminalColorProjection(resolveEffectiveTokens(settings, true));
    const usual = drawn({}).palette;
    const around = (child: ReactNode) =>
      createElement(PairedPalette, { settings, children: child });
    const moss = drawn({ around });
    expect(moss.palette.background).not.toBe(usual.background);
    expect(moss.palette.foreground).not.toBe(usual.foreground);
    expect({ ...moss.palette, background: "", cursorAccent: "" }).toEqual({
      ...desktop.palette,
      background: "",
      cursorAccent: "",
    });
  });

  it("ask for more contrast where the person does", () => {
    const usual = drawn({});
    const more = drawn({ increasedContrast: true });
    expect(more.minimumContrastRatio).toBeGreaterThan(usual.minimumContrastRatio);
    expect(contrastRatio(more.palette.foreground, more.palette.background)).toBeGreaterThan(
      contrastRatio(usual.palette.foreground, usual.palette.background),
    );
  });

  it.each(["light", "dark"] as const)(
    "keep what is printed readable, also on the marks of a find, in %s",
    (scheme) => {
      const inks = [
        {},
        ...Array.from({ length: 16 }, (_, index) => ({ fg: { kind: "palette" as const, index } })),
      ];
      const faint: Array<string> = [];
      for (const { id } of MOBILE_THEME_PRESETS)
        for (const increasedContrast of [false, true]) {
          const options = { presetId: String(id) as MobileThemePresetId, increasedContrast };
          const own = terminalColorsForScheme(scheme, "colour", undefined, options);
          const least = own.minimumContrastRatio;
          const well = colorsForScheme(scheme, "colour", undefined, options).instrumentWell;
          const palette = { ...own.palette, background: well };
          const { current, match } = terminalHits(palette, scheme);
          if (contrastRatio(current.ink ?? "", current.fill) < least)
            faint.push(`${id} ${increasedContrast} current`);
          for (const background of [well, match.fill])
            for (const style of inks) {
              const { color } = terminalRunColours(style, { ...palette, background }, least);
              if (contrastRatio(color, background) < least)
                faint.push(`${id} ${increasedContrast} ${JSON.stringify(style)} on ${background}`);
            }
        }
      expect(faint).toEqual([]);
    },
  );
});
