import { describe, expect, it } from "vitest";
import { contrastRatio, hexToOklch } from "./color";
import {
  MINIMUM_CONTRAST,
  inksOverGlass,
  meetsContrast,
  mixHex,
  paintedRoles,
  workspaceSurfaces,
} from "./contrast";
import { SEARCH_HIT } from "./editorColors";
import { THEME_PRESETS, resolveThemePresetTokens } from "./presets";

describe("theme contrast validation", () => {
  it("publishes WCAG minimum contrast thresholds", () => {
    expect(MINIMUM_CONTRAST["normal-text"]).toBe(4.5);
    expect(MINIMUM_CONTRAST["large-text"]).toBe(3);
    expect(MINIMUM_CONTRAST["ui"]).toBe(3);
  });

  it("passes black-on-white at normal-text contrast", () => {
    expect(meetsContrast("#000000", "#ffffff", "normal-text")).toBe(true);
  });

  it("fails low-contrast pairs at normal-text level", () => {
    expect(meetsContrast("#1a1a1c", "#0d0d0f", "normal-text")).toBe(false);
  });

  it("passes ui-level contrast for borders and controls", () => {
    expect(meetsContrast("#d8d8d4", "#0d0d0f", "ui")).toBe(true);
  });
});

describe("the colours a window paints", () => {
  const OLED = new Set(["monolith", "ink", "obsidian", "onyx"]);
  const schemes = THEME_PRESETS.flatMap((preset) =>
    (["light", "dark"] as const).map((mode) => {
      const tokens = resolveThemePresetTokens(preset.id, mode);
      const surfaces = workspaceSurfaces(tokens, mode);
      const painted = paintedRoles(tokens, surfaces, mode);
      const role = (name: string): string => painted[name] ?? "";
      return { name: `${preset.id} ${mode}`, id: preset.id, mode, tokens, surfaces, role };
    }),
  );

  it("sets the sidebar a step darker than the page in every preset, down to black", () => {
    for (const { name, id, mode, surfaces, role } of schemes) {
      const step = hexToOklch(surfaces.base).l - hexToOklch(role("sidebar")).l;
      if (mode === "dark" && OLED.has(id)) expect(role("sidebar"), name).toBe("#000000");
      else expect(step, name).toBeGreaterThan(0.025);
    }
  });

  it("keeps the words on a search hit readable in every preset", () => {
    for (const { name, mode, role } of schemes) {
      const marked: ReadonlyArray<readonly [words: string, mark: string]> =
        mode === "light"
          ? [
              [role("text-primary"), SEARCH_HIT.match],
              [role("text-primary"), SEARCH_HIT.current],
            ]
          : [[role("workspace"), SEARCH_HIT.current]];
      for (const [words, mark] of marked) {
        expect(contrastRatio(words, mark), `${name} on ${mark}`).toBeGreaterThan(
          MINIMUM_CONTRAST["normal-text"],
        );
      }
    }
  });

  it("paints the page and its fills in the colours the theme writes, so glass and opaque agree", () => {
    for (const { name, tokens, surfaces, role } of schemes) {
      expect(surfaces.base, name).toBe(tokens.workspace);
      for (const id of ["workspace", "control", "control-hover", "border", "selection"]) {
        expect(role(id), `${name} ${id}`).toBe(tokens[id]);
      }
    }
  });

  it("keeps a card, a float and the message box in the page's own hue", () => {
    // What a menu is mixed from once leaned warm over a cool page.
    const lean = (hex: string) => {
      const { c, h } = hexToOklch(hex);
      const radians = (h * Math.PI) / 180;
      return [c * Math.cos(radians), c * Math.sin(radians)] as const;
    };
    for (const { name, surfaces } of schemes) {
      const [a, b] = lean(surfaces.base);
      for (const part of ["card", "popup", "composer"] as const) {
        const [x, y] = lean(surfaces[part]);
        expect(Math.hypot(x - a, y - b), `${name} ${part}`).toBeLessThan(0.009);
      }
    }
  });

  it("parts a card, a control and a line from the page in every preset", () => {
    for (const { name, surfaces, role } of schemes) {
      expect(contrastRatio(surfaces.card, surfaces.base), name).toBeGreaterThanOrEqual(1.04);
      expect(contrastRatio(role("control"), surfaces.base), name).toBeGreaterThanOrEqual(1.06);
      expect(contrastRatio(role("border"), surfaces.base), name).toBeGreaterThanOrEqual(1.18);
    }
  });

  it("keeps text readable on every ground it is painted on", () => {
    for (const { name, surfaces, role } of schemes) {
      const quiet = [surfaces.base, surfaces.card, role("sidebar"), role("floating")];
      const spoken = [...quiet, surfaces.selected, role("control"), role("selection")];
      for (const under of quiet) {
        for (const ink of ["text-muted", "accent-text", "danger-text", "warning-text"]) {
          expect(meetsContrast(role(ink), under, "normal-text"), `${name} ${ink}`).toBe(true);
        }
      }
      for (const under of spoken) {
        for (const ink of ["text-secondary", "progress-text"]) {
          expect(meetsContrast(role(ink), under, "normal-text"), `${name} ${ink}`).toBe(true);
        }
      }
    }
  });

  it("lifts the two quiet inks together over a window's glass, as far as its density asks and no further", () => {
    for (const { name, mode, tokens, surfaces } of schemes) {
      const painted = paintedRoles(tokens, surfaces, mode);
      const own = (role: string): string => painted[role] ?? "";
      const desktop = mode === "light" ? "#000000" : "#ffffff";
      const over = (ink: string, density: number): number =>
        Math.min(
          ...["workspace", "sidebar"].map((ground) =>
            contrastRatio(ink, mixHex(desktop, own(ground), density / 100)),
          ),
        );
      // An opaque window asks for nothing.
      expect(inksOverGlass(painted, mode, 100), name).toEqual({
        secondary: own("text-secondary"),
        muted: own("text-muted"),
      });
      let before = 1;
      for (const density of [92, 88, 81, 75]) {
        const { secondary, muted } = inksOverGlass(painted, mode, density);
        const where = `${name} at ${density}`;
        // The reading ink is as far as a quiet ink goes, even where that is short.
        expect(over(muted, density), where).toBeGreaterThanOrEqual(
          Math.min(4.5, over(own("text-primary"), density)),
        );
        expect(over(secondary, density), where).toBeGreaterThanOrEqual(over(muted, density));
        // Thinner glass lifts further.
        const lift = contrastRatio(muted, own("text-muted"));
        expect(lift, where).toBeGreaterThanOrEqual(before);
        before = lift;
      }
    }
  });

  it("paints a role as the person set it", () => {
    const tokens = { ...resolveThemePresetTokens("system", "dark"), sidebar: "#303040" };
    const overrides = new Set(["sidebar"]);
    const surfaces = workspaceSurfaces(tokens, "dark", { overrides });
    const painted = paintedRoles(tokens, surfaces, "dark", overrides);
    expect(painted.sidebar).toBe("#303040");
    expect(painted.workspace).toBe(surfaces.base);
  });
});
