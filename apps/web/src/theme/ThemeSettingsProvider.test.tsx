import {
  DEFAULT_THEME_SETTINGS,
  decodeThemeSettings,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { INCREASED_CONTRAST_TEXT, type EditorColorProjection } from "@octant/theme/editor-colors";
import {
  hexToOklch,
  MONO_STYLE_TOKENS,
  resolveEffectiveTokens,
  THEME_PRESETS,
} from "@octant/theme";
import { act, render } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { followSystemIncreasedContrast } from "./increasedContrastAttribute";
import {
  ThemeSettingsProvider,
  useEditorColorProjection,
  useTerminalColorProjection,
} from "./ThemeSettingsProvider";

/** A see-through layer the provider wrote on the root: its colour and how much of it there is. */
function glassLayer(property: string): { readonly color: string; readonly percent: number } {
  const value = document.documentElement.style.getPropertyValue(property);
  const layer = /^color-mix\(in srgb, (#[0-9a-f]{6}) ([\d.]+)%, transparent\)$/.exec(value);
  if (layer === null) throw new Error(`${property} is not a share of a colour: "${value}"`);
  return { color: layer[1] ?? "", percent: Number(layer[2]) };
}

/** How dense the sidebar's and the page's ground are painted at each level, in percent. */
interface GlassDensities {
  readonly mode: "dark" | "light";
  readonly at: string;
  readonly tint?: number;
  readonly subtle: number;
  readonly strong: number;
}

const channels = (hex: string): ReadonlyArray<number> =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

/** WCAG contrast, unrounded: a blend rounded to whole channels moves it by 0.06 here. */
function contrast(one: ReadonlyArray<number>, other: ReadonlyArray<number>): number {
  const [light = 0, dark = 0] = [one, other]
    .map((color) => {
      const [r = 0, g = 0, b = 0] = color.map((channel) => {
        const v = channel / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    })
    .sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

describe("ThemeSettingsProvider", () => {
  it("projects the shared workspace and respects mode-specific surface overrides until unmounted", () => {
    const settings = decodeThemeSettings({
      ...DEFAULT_THEME_SETTINGS,
      mode: "dark",
      semanticOverrides: [
        { role: "workspace", color: "#f2efe8", mode: "light" },
        { role: "floating", color: "#ffffff", mode: "light" },
      ],
    });
    const { rerender, unmount } = render(
      <ThemeSettingsProvider settings={settings}>{null}</ThemeSettingsProvider>,
    );
    const read = (role: string) =>
      document.documentElement.style.getPropertyValue("--octant-" + role);
    expect(read("workspace-base")).toBe("#141519");
    expect(read("card-surface")).toBe("#1b1c21");
    expect(read("float")).toBe("#212228");
    rerender(
      <ThemeSettingsProvider settings={{ ...settings, mode: "light" }}>
        {null}
      </ThemeSettingsProvider>,
    );
    expect(read("workspace-base")).toBe("#f2efe8");
    expect(read("card-surface")).toBe("#ffffff");
    expect(read("decision-surface")).toBe("#ffffff");
    expect(read("float")).toBe("#ffffff");
    rerender(
      <ThemeSettingsProvider settings={{ ...settings, increasedContrast: true }}>
        {null}
      </ThemeSettingsProvider>,
    );
    expect(read("workspace-base")).toBe(read("workspace"));
    expect(read("float")).toBe("#212228");
    unmount();
    for (const role of ["workspace-base", "card-surface", "decision-surface"]) {
      expect(read(role), role).toBe("");
    }
    expect(document.documentElement.style.getPropertyValue("--oct-composer-tint")).toBe("");
    expect(read("float")).toBe("");
  });

  it("paints the page, its fills and its lines as the window shows them, with the legacy surface aliases, in light mode", () => {
    const result = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "light" }}>
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );

    const root = document.documentElement;
    const read = (role: string) => root.style.getPropertyValue(`--octant-${role}`);
    expect(root.dataset.octantThemeMode).toBe("light");
    for (const page of ["workspace", "surface", "surface-canvas", "app-background", "chrome"]) {
      expect(read(page), page).toBe("#ffffff");
    }
    expect(read("workspace-base")).toBe("#ffffff");
    expect(read("sidebar")).toBe("#f0f1f4");
    expect(read("sidebar-opaque")).toBe("#f0f1f4");
    expect(read("surface-raised")).toBe("#ffffff");
    expect(read("surface-muted")).toBe("#eceef2");
    expect(read("surface-hover")).toBe("#e2e4ea");
    expect(read("surface-selected")).toBe("#e9ebf0");
    expect(read("border-subtle")).toBe("#dfe1e7");
    expect(read("focus")).toBe("#4656e0");
    expect(read("palette-green")).toBe("#41761c");
    // Glass is tinted with the colours the opaque window paints, on the sidebar
    // alone and on the whole window.
    expect(read("sidebar-translucent")).toBe(
      "color-mix(in srgb, var(--octant-sidebar) 91.96%, transparent)",
    );
    expect(read("sidebar-translucent-subtle")).toBe("color-mix(in srgb, #f0f1f4 88%, transparent)");
    expect(read("workspace-translucent-subtle")).toBe(
      "color-mix(in srgb, #ffffff 88%, transparent)",
    );

    result.unmount();
    for (const role of [
      "surface",
      "sidebar",
      "sidebar-translucent",
      "sidebar-translucent-subtle",
      "workspace-translucent-subtle",
    ]) {
      expect(read(role), role).toBe("");
    }
  });

  it("writes every role as the window paints it, in every preset, with the sidebar a step darker than the page", () => {
    const root = document.documentElement;
    const read = (role: string) => root.style.getPropertyValue(`--octant-${role}`);
    for (const preset of THEME_PRESETS) {
      for (const mode of preset.supportedModes) {
        const settings = decodeThemeSettings({
          ...DEFAULT_THEME_SETTINGS,
          mode,
          [`${mode}PresetId`]: preset.id,
        });
        const { painted, surfaces } = resolveEffectiveTokens(settings, mode === "dark");
        const result = render(
          <ThemeSettingsProvider settings={settings}>{null}</ThemeSettingsProvider>,
        );
        const name = `${preset.id} ${mode}`;
        for (const [role, color] of Object.entries(painted)) {
          expect(read(role), `${name} ${role}`).toBe(color);
        }
        expect(read("workspace"), name).toBe(surfaces.base);
        const step = hexToOklch(read("workspace")).l - hexToOklch(read("sidebar")).l;
        // Black is the floor: an OLED page is too near it for a whole step.
        if (read("sidebar") === "#000000") expect(step, name).toBeGreaterThan(0);
        else expect(step, name).toBeGreaterThan(0.025);
        result.unmount();
        for (const role of Object.keys(painted)) expect(read(role), `${name} ${role}`).toBe("");
      }
    }
  });

  it("paints a colour the person set themselves as they set it", () => {
    const settings = decodeThemeSettings({
      ...DEFAULT_THEME_SETTINGS,
      mode: "dark",
      semanticOverrides: [{ role: "sidebar", color: "#303040", mode: "dark" }],
    });
    const result = render(
      <ThemeSettingsProvider settings={settings}>{null}</ThemeSettingsProvider>,
    );
    const { style } = document.documentElement;
    expect(style.getPropertyValue("--octant-sidebar")).toBe("#303040");
    expect(style.getPropertyValue("--octant-workspace")).toBe("#141519");
    expect(glassLayer("--octant-sidebar-ground-subtle").color).toBe("#303040");
    result.unmount();
  });

  it.each(["dark", "light"] as const)(
    "leaves no colour of the %s theme behind once it unmounts",
    (mode) => {
      const root = document.documentElement;
      const result = render(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode, glassTint: 60 }}>
          {null}
        </ThemeSettingsProvider>,
      );
      expect(root.style.cssText).toContain("--octant-workspace-ground-strong");
      result.unmount();
      expect(root.style.cssText).not.toContain("--oct");
    },
  );

  it("gives the cards that ask the theme's own colours until it unmounts", () => {
    const { style } = document.documentElement;
    const read = (role: string) => style.getPropertyValue(`--octant-ask-theme-${role}`);
    const written = {
      dark: {
        floating: "#212228",
        control: "#26272e",
        "control-hover": "#2f3038",
        "control-pressed": "#393b44",
        border: "#2a2b32",
        "border-strong": "#44464f",
        "text-muted": "#868a94",
      },
      light: {
        floating: "#ffffff",
        control: "#eceef2",
        "control-hover": "#e2e4ea",
        "control-pressed": "#d5d8e0",
        border: "#dfe1e7",
        "border-strong": "#b9bdc7",
        "text-muted": "#646a76",
      },
    } as const;
    for (const mode of ["dark", "light"] as const) {
      const result = render(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode }}>
          {null}
        </ThemeSettingsProvider>,
      );
      for (const [role, color] of Object.entries(written[mode])) {
        expect(read(role), `${mode} ${role}`).toBe(color);
      }
      // Increased contrast swaps the inks in the stylesheet, so no inline copy
      // of one may stand in its way.
      result.rerender(
        <ThemeSettingsProvider
          settings={{ ...DEFAULT_THEME_SETTINGS, mode, increasedContrast: true }}
        >
          {null}
        </ThemeSettingsProvider>,
      );
      expect(read("text-muted")).toBe("");
      expect(read("control")).not.toBe("");
      result.unmount();
      for (const role of Object.keys(written[mode])) expect(read(role), role).toBe("");
    }
  });

  it("draws the code editor and the terminal on the page the window paints", () => {
    const seen: Array<readonly [string, string]> = [];
    const Probe = () => {
      seen.push([
        useEditorColorProjection().background,
        useTerminalColorProjection().palette.background,
      ]);
      return null;
    };
    const result = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark" }}>
        <Probe />
      </ThemeSettingsProvider>,
    );
    expect(seen.at(-1)).toEqual(["#141519", "#141519"]);
    result.rerender(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "light" }}>
        <Probe />
      </ThemeSettingsProvider>,
    );
    expect(seen.at(-1)).toEqual(["#ffffff", "#ffffff"]);
    result.unmount();
  });

  it("remembers the chosen mode so the next window can paint it on its first frame", () => {
    localStorage.clear();
    const result = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "light" }}>
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );
    expect(localStorage.getItem("octant.theme-mode")).toBe("light");
    result.unmount();
  });

  it("keeps the window's theme when a nested provider, such as Settings, closes", () => {
    const root = document.documentElement;
    const settings = { ...DEFAULT_THEME_SETTINGS, mode: "light" as const, increasedContrast: true };
    const frame = (settingsOpen: boolean) => (
      <ThemeSettingsProvider settings={settings}>
        {settingsOpen ? (
          <ThemeSettingsProvider settings={settings}>
            <div>Settings</div>
          </ThemeSettingsProvider>
        ) : (
          <div>Workspace</div>
        )}
      </ThemeSettingsProvider>
    );
    const result = render(frame(true));
    result.rerender(frame(false));

    expect(root.dataset.octantThemeMode).toBe("light");
    expect(root.style.colorScheme).toBe("light");
    expect(root.style.getPropertyValue("--octant-workspace")).toBe("#ffffff");
    expect(root.style.getPropertyValue("--octant-ask-theme-control")).toBe("#eceef2");
    expect(root.getAttribute("data-octant-increased-contrast")).toBe("true");

    result.unmount();
    expect(root.dataset.octantThemeMode).toBeUndefined();
    expect(root.style.getPropertyValue("--octant-workspace")).toBe("");
  });

  it("keeps a covering surface's own theme over the window's until it leaves", () => {
    const root = document.documentElement;
    const day = { ...DEFAULT_THEME_SETTINGS, mode: "light" as const };
    const frame = (window: typeof day, covered: boolean) => (
      <>
        {covered ? (
          <ThemeSettingsProvider
            overWindow
            rememberMode={false}
            settings={{ ...window, mode: "dark" }}
          >
            <div>Zen</div>
          </ThemeSettingsProvider>
        ) : null}
        <ThemeSettingsProvider settings={window}>
          <div>Workspace</div>
        </ThemeSettingsProvider>
      </>
    );
    const result = render(frame(day, true));
    expect(root.dataset.octantThemeMode).toBe("dark");

    // The window's own provider repaints after it, and the desk stays dark.
    result.rerender(frame({ ...day, reducedMotion: true }, true));
    expect(root.dataset.octantThemeMode).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");

    result.rerender(frame(day, false));
    expect(root.dataset.octantThemeMode).toBe("light");
    expect(root.style.getPropertyValue("--octant-workspace")).toBe("#ffffff");
    result.unmount();
  });

  it("clamps a chosen glass tint at paint time", () => {
    const result = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "light", glassTint: 20 }}>
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );
    const root = document.documentElement;
    // The saved 20 is untouched, only the paint is clamped, at light's own floor.
    for (const level of ["", "-subtle", "-strong"]) {
      expect(root.style.getPropertyValue(`--octant-workspace-translucent${level}`)).toBe(
        "color-mix(in srgb, #ffffff 76%, transparent)",
      );
    }
    result.unmount();
  });

  it.each([
    // The coat with most of a second one, to a hundredth of a percent.
    { mode: "dark", at: "its own levels", subtle: 88.3, strong: 81.1 },
    { mode: "light", at: "its own levels", subtle: 91.96, strong: 89.2 },
    // A saved Tint under the floor of 45% is painted at it, in both levels.
    { mode: "dark", at: "a Tint of 8", tint: 8, subtle: 75.25, strong: 75.25 },
    // Light never goes thinner than its own Strong, so a page stays near white,
    // and every step of the slider above that lays more.
    { mode: "light", at: "a Tint of 45", tint: 45, subtle: 89.2, strong: 89.2 },
    { mode: "light", at: "a Tint of 65", tint: 65, subtle: 92, strong: 92 },
    // Near the ceiling less than a whole second coat is left, and at the
    // ceiling none.
    { mode: "dark", at: "a Tint of 89", tint: 89, subtle: 89.99, strong: 89.99 },
    { mode: "dark", at: "a Tint of 90", tint: 90, subtle: 90, strong: 90 },
    { mode: "light", at: "a Tint of 90", tint: 90, subtle: 95.5, strong: 95.5 },
  ] satisfies ReadonlyArray<GlassDensities>)(
    "tints the sidebar and the page at one density, each in its own colour, in $mode at $at",
    ({ mode, tint, ...levels }: GlassDensities) => {
      const result = render(
        <ThemeSettingsProvider
          settings={{
            ...DEFAULT_THEME_SETTINGS,
            mode,
            ...(tint === undefined ? {} : { glassTint: tint }),
          }}
        >
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      const { style } = document.documentElement;
      for (const level of ["subtle", "strong"] as const) {
        const page = glassLayer(`--octant-workspace-ground-${level}`);
        const sidebar = glassLayer(`--octant-sidebar-ground-${level}`);
        expect(page.percent, `${level} page`).toBeCloseTo(levels[level], 2);
        expect(sidebar.percent, `${level} sidebar`).toBe(page.percent);
        // The step between the two is the theme's, so it shows over any desktop.
        expect(page.color).toBe(mode === "dark" ? "#141519" : "#ffffff");
        expect(sidebar.color).toBe(mode === "dark" ? "#0e0f12" : "#f0f1f4");
        expect(hexToOklch(page.color).l - hexToOklch(sidebar.color).l).toBeGreaterThan(0.025);
        // The coat alone, which a picture's veil is made of, is a lighter layer
        // of the same colour.
        const coat = glassLayer(`--octant-workspace-translucent-${level}`);
        expect(coat.color).toBe(page.color);
        expect(coat.percent).toBeLessThanOrEqual(page.percent);
      }
      result.unmount();
      for (const role of ["sidebar", "workspace"]) {
        for (const level of ["subtle", "strong"]) {
          expect(style.getPropertyValue(`--octant-${role}-ground-${level}`)).toBe("");
          expect(style.getPropertyValue(`--octant-${role}-translucent-${level}`)).toBe("");
        }
      }
    },
  );

  // Over the worst bare desktop (white behind a dark theme, black behind a light
  // one) thin glass gives secondary and meta text the secondary ink, which holds
  // the 3:1 a label needs (DESIGN.md, Translucency).
  it.each([
    { mode: "dark", level: "subtle", desktop: 255, list: 3.8 },
    { mode: "dark", level: "strong", desktop: 255, list: 3.0 },
    { mode: "light", level: "subtle", desktop: 0, list: 4.5 },
    { mode: "light", level: "strong", desktop: 0, list: 4.5 },
  ] as const)(
    "keeps a thread row's age, the group captions and the page's meta readable on their grounds over the worst desktop in $mode $level",
    ({ mode, level, desktop, list }) => {
      const result = render(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode }}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      const root = document.documentElement;
      const ink = (role: string) => root.style.getPropertyValue(`--octant-text-${role}`);
      for (const role of ["sidebar", "workspace"]) {
        const ground = glassLayer(`--octant-${role}-ground-${level}`);
        const behind = channels(ground.color).map(
          (channel) => (channel * ground.percent + desktop * (100 - ground.percent)) / 100,
        );
        expect(contrast(channels(ink("secondary")), behind), role).toBeGreaterThanOrEqual(list);
      }
      result.unmount();
    },
  );

  it("writes no frost share on the window, since no card on Home or New thread is frosted", () => {
    const root = document.documentElement;
    const result = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark", glassTint: 100 }}>
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );
    expect(root.style.getPropertyValue("--octant-frost-keep-subtle")).toBe("");
    expect(root.style.getPropertyValue("--octant-frost-keep-strong")).toBe("");
    result.unmount();
  });

  it("paints the dark window coat at 74% for Subtle and 58% for Strong, and a saved low Tint at the floor", () => {
    const root = document.documentElement;
    const result = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark" }}>
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );
    const coat = (level: "subtle" | "strong") =>
      root.style.getPropertyValue(`--octant-workspace-translucent-${level}`);
    expect(coat("subtle")).toMatch(/ 74%, transparent\)$/);
    expect(coat("strong")).toMatch(/ 58%, transparent\)$/);
    result.rerender(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark", glassTint: 8 }}>
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );
    // A Tint replaces both levels and is clamped at the dark floor of 45%.
    expect(coat("subtle")).toMatch(/ 45%, transparent\)$/);
    expect(coat("strong")).toMatch(/ 45%, transparent\)$/);
    result.unmount();
  });

  it("paints flat unless the person chose a depth, honours a saved Subtle or Raised, and suppresses it under increased contrast", () => {
    const draw = (settings: ThemeSettings) => (
      <ThemeSettingsProvider settings={settings}>
        <div />
      </ThemeSettingsProvider>
    );
    const root = document.documentElement;
    // A theme saved before the choice existed carries no depth.
    const older = decodeThemeSettings({ ...DEFAULT_THEME_SETTINGS });
    expect(older.depth).toBeUndefined();
    const result = render(draw(older));
    expect(root.dataset.octantDepth).toBe("flat");
    for (const depth of ["subtle", "raised", "flat"] as const) {
      // As it comes back from storage: the choice survives decoding untouched.
      const saved = decodeThemeSettings({ ...DEFAULT_THEME_SETTINGS, depth });
      expect(saved.depth).toBe(depth);
      result.rerender(draw(saved));
      expect(root.dataset.octantDepth).toBe(depth);
      result.rerender(draw({ ...saved, increasedContrast: true }));
      expect(root.dataset.octantDepth).toBe("flat");
    }
    result.unmount();
    expect(root.dataset.octantDepth).toBeUndefined();
  });

  it("publishes density, text smoothing, timestamp format and the custom contrast step for the stylesheets", () => {
    const result = render(
      <ThemeSettingsProvider
        settings={{
          ...DEFAULT_THEME_SETTINGS,
          mode: "dark",
          density: "compact",
          fontSmoothing: "off",
          timestampFormat: "24h",
          darkPresetId: "custom" as never,
          customThemeDark: {
            ground: "#1b1d23",
            ink: "#f2f2f4",
            accent: "#7aa2ff",
            contrast: "firm",
          } as never,
        }}
      >
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );
    const root = document.documentElement;
    expect(root.dataset.octantDensity).toBe("compact");
    expect(root.dataset.octantFontSmoothing).toBe("off");
    expect(root.dataset.octantTimestampFormat).toBe("24h");
    expect(root.style.getPropertyValue("--oct-contrast-scale")).toBe("1.5");
    result.rerender(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark" }}>
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );
    expect(root.dataset.octantDensity).toBe("comfortable");
    // Smooth is the default; only a stored "off" turns it off.
    expect(root.dataset.octantFontSmoothing).toBe("on");
    expect(root.dataset.octantTimestampFormat).toBeUndefined();
    expect(root.style.getPropertyValue("--oct-contrast-scale")).toBe("");
    result.rerender(
      <ThemeSettingsProvider
        settings={{
          ...DEFAULT_THEME_SETTINGS,
          mode: "dark",
          fontSmoothing: "auto",
          timestampFormat: "12h",
        }}
      >
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );
    expect(root.dataset.octantFontSmoothing).toBe("on");
    expect(root.dataset.octantTimestampFormat).toBe("12h");
    result.unmount();
    expect(root.dataset.octantFontSmoothing).toBeUndefined();
    expect(root.dataset.octantTimestampFormat).toBeUndefined();
  });

  it("keeps the first thread in view in the sidebar where it stood when Density changes", () => {
    const draw = (density: "compact" | "comfortable" | "spacious") => (
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, density }}>
        <div className="project-nav__list">
          {Array.from({ length: 20 }, (_, index) => (
            <div className="sidebar-navigation__thread-row" key={index} />
          ))}
        </div>
      </ThemeSettingsProvider>
    );
    const { container, rerender } = render(draw("comfortable"));
    const list = container.querySelector(".project-nav__list")!;
    // Laid out by the density on the page, as the stylesheets do.
    const rowHeights: Readonly<Record<string, number>> = {
      compact: 56,
      comfortable: 64,
      spacious: 72,
    };
    const rowHeight = () => rowHeights[document.documentElement.dataset.octantDensity ?? ""] ?? NaN;
    list.getBoundingClientRect = () => new DOMRect(0, 100, 240, 300);
    [...list.children].forEach((row, index) => {
      row.getBoundingClientRect = () =>
        new DOMRect(0, 100 - list.scrollTop + index * rowHeight(), 240, rowHeight());
    });

    // The sixth thread is the first in view, with 10px of it out of sight.
    list.scrollTop = 5 * 64 + 10;
    rerender(draw("spacious"));
    expect(list.scrollTop).toBe(5 * 72 + 10);
    rerender(draw("compact"));
    expect(list.scrollTop).toBe(5 * 56 + 10);
    rerender(draw("comfortable"));
    expect(list.scrollTop).toBe(5 * 64 + 10);

    // A list at its top stays at its top, and a long one keeps its place by itself.
    list.scrollTop = 0;
    rerender(draw("spacious"));
    expect(list.scrollTop).toBe(0);
    list.classList.add("project-threads__virtual-list");
    list.scrollTop = 370;
    rerender(draw("comfortable"));
    expect(list.scrollTop).toBe(370);
  });

  it("publishes accessibility state on the data-octant-* attributes the stylesheets read", () => {
    const result = render(
      <ThemeSettingsProvider
        settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark", reducedMotion: true }}
      >
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );

    const root = document.documentElement;
    expect(root.getAttribute("data-octant-theme-mode")).toBe("dark");
    expect(root.getAttribute("data-octant-reduced-motion")).toBe("true");
    expect(root.getAttribute("data-octant-reduced-transparency")).toBe("false");
    expect(root.getAttribute("data-octant-increased-contrast")).toBe("false");

    result.unmount();
    expect(root.getAttribute("data-octant-theme-mode")).toBeNull();
    expect(root.getAttribute("data-octant-reduced-motion")).toBeNull();
  });

  it("publishes the colour style by default and the old name, Mono on request, and Mono under increased contrast", () => {
    const root = document.documentElement;
    const published = (settings: typeof DEFAULT_THEME_SETTINGS) => {
      const view = render(
        <ThemeSettingsProvider settings={settings}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      const value = root.getAttribute("data-octant-style");
      view.unmount();
      return value;
    };
    expect(published(DEFAULT_THEME_SETTINGS)).toBe("colour");
    expect(root.getAttribute("data-octant-style")).toBeNull();
    expect(published({ ...DEFAULT_THEME_SETTINGS, style: "default" })).toBe("colour");
    expect(published({ ...DEFAULT_THEME_SETTINGS, style: "vivid" })).toBe("colour");
    expect(published({ ...DEFAULT_THEME_SETTINGS, style: "mono" })).toBe("mono");
    expect(published({ ...DEFAULT_THEME_SETTINGS, style: "vivid", increasedContrast: true })).toBe(
      "mono",
    );
  });

  it("projects the accent-text role so accent used as text carries its own contrast guarantee", () => {
    const result = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark" }}>
        <div>Theme content</div>
      </ThemeSettingsProvider>,
    );

    const root = document.documentElement;
    expect(root.style.getPropertyValue("--octant-accent-text")).not.toBe("");

    result.unmount();
  });

  it("reports the resolved palette to the desktop that owns the approval view", () => {
    const setApprovalSurfacePalette = vi.fn();
    const host = window as unknown as { octantHost?: unknown };
    host.octantHost = {
      setProviderCredential: vi.fn(),
      addProviderApiKey: vi.fn(),
      listProviderApiKeys: vi.fn(async () => []),
      renameProviderApiKey: vi.fn(),
      replaceProviderApiKey: vi.fn(),
      removeProviderApiKey: vi.fn(),
      setActiveProviderApiKey: vi.fn(),
      moveProviderApiKey: vi.fn(),
      providerCredentialStatus: vi.fn(),
      clearProviderCredential: vi.fn(),
      setApprovalSurfacePalette,
    };
    try {
      const result = render(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark" }}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(setApprovalSurfacePalette).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "dark", surface: "#212228" }),
      );
      result.unmount();
    } finally {
      delete host.octantHost;
    }
  });

  it("applies the high-contrast text with the in-app setting alone, and drops it when the setting is turned off", () => {
    const root = document.documentElement;
    for (const mode of ["light", "dark"] as const) {
      const result = render(
        <ThemeSettingsProvider
          settings={{ ...DEFAULT_THEME_SETTINGS, mode, increasedContrast: true }}
        >
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("true");
      // The stylesheet maps the text roles to their high-contrast values under
      // this attribute; an inline colour would outrank that rule.
      expect(root.style.getPropertyValue("--octant-text-primary")).toBe("");
      expect(root.style.getPropertyValue("--octant-text-muted")).toBe("");

      // Another appearance change leaves the contrast state where it was.
      result.rerender(
        <ThemeSettingsProvider
          settings={{ ...DEFAULT_THEME_SETTINGS, mode, glassTint: 30, increasedContrast: true }}
        >
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("true");

      result.rerender(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode }}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("false");
      expect(root.style.getPropertyValue("--octant-text-primary")).not.toBe("");
      result.unmount();
    }
  });

  it("keeps increased contrast on while the system asks for more contrast, whatever the setting says", () => {
    const listeners = new Set<() => void>();
    let systemMore = true;
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return query === "(prefers-contrast: more)" && systemMore;
      },
      media: query,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }));
    const root = document.documentElement;
    try {
      const result = render(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, increasedContrast: false }}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("true");
      expect(root.style.getPropertyValue("--octant-text-primary")).toBe("");
      // The system's request also selects the grey style and roles, not the
      // blue accent and amber warning of the colour style.
      expect(root.getAttribute("data-octant-style")).toBe("mono");
      expect(root.style.getPropertyValue("--octant-accent")).toBe(
        MONO_STYLE_TOKENS.light["accent"],
      );

      systemMore = false;
      act(() => {
        for (const listener of listeners) listener();
      });
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("false");
      expect(root.style.getPropertyValue("--octant-text-primary")).not.toBe("");
      expect(root.getAttribute("data-octant-style")).toBe("colour");
      expect(root.style.getPropertyValue("--octant-accent")).not.toBe(
        MONO_STYLE_TOKENS.light["accent"],
      );
      result.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws the system's increased contrast before the settings load and after they unmount", () => {
    const listeners = new Set<() => void>();
    let systemMore = true;
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return query === "(prefers-contrast: more)" && systemMore;
      },
      media: query,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }));
    const root = document.documentElement;
    const stopFollowing = followSystemIncreasedContrast();
    try {
      // Loading, pairing, and disconnected screens render before any settings
      // provider mounts; the system preference must already reach them.
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("true");

      const result = render(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, increasedContrast: false }}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("true");
      // Returning to the disconnected screen unmounts the provider.
      result.unmount();
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("true");

      systemMore = false;
      for (const listener of listeners) listener();
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("false");
      systemMore = true;
      for (const listener of listeners) listener();
      expect(root.getAttribute("data-octant-increased-contrast")).toBe("true");
    } finally {
      stopFollowing();
      expect(listeners.size).toBe(0);
      vi.unstubAllGlobals();
    }
  });

  it("keys every high-contrast stylesheet rule off the attribute the setting and the system preference share", () => {
    const sheets: Array<string> = [];
    const walk = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith(".css")) sheets.push(path);
      }
    };
    walk(resolve(process.cwd(), "src"));
    for (const sheet of sheets) {
      expect(readFileSync(sheet, "utf8"), sheet).not.toMatch(/prefers-contrast/);
    }
    const tokens = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    const block = /:root\[data-octant-increased-contrast="true"\] \{([^}]*)\}/.exec(tokens)?.[1];
    expect(block).toContain("--octant-text-primary: var(--octant-text-primary-high-contrast);");
    expect(block).toContain("--octant-text-secondary: var(--octant-text-secondary-high-contrast);");
    expect(block).toContain("--octant-text-muted: var(--octant-text-muted-high-contrast);");
  });
  it("draws the code editor in the same increased-contrast ink as the rest of the window", () => {
    const seen: Array<EditorColorProjection> = [];
    const Probe = () => {
      seen.push(useEditorColorProjection());
      return null;
    };
    for (const mode of ["light", "dark"] as const) {
      render(
        <ThemeSettingsProvider
          settings={{ ...DEFAULT_THEME_SETTINGS, mode, increasedContrast: true }}
        >
          <Probe />
        </ThemeSettingsProvider>,
      ).unmount();
      expect(seen.at(-1)).toMatchObject(INCREASED_CONTRAST_TEXT[mode]);
    }

    // The editor cannot read the stylesheet, so its ink must be the very
    // values the stylesheet swaps in for each mode.
    const sheet = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    const blocks = {
      dark: /^:root \{([^}]*)\}/m.exec(sheet)?.[1] ?? "",
      light: /^html\[data-octant-theme-mode="light"\] \{([^}]*)\}/m.exec(sheet)?.[1] ?? "",
    };
    for (const mode of ["light", "dark"] as const) {
      const ink = INCREASED_CONTRAST_TEXT[mode];
      expect(blocks[mode]).toContain(`--octant-text-primary-high-contrast: ${ink.foreground};`);
      expect(blocks[mode]).toContain(`--octant-text-muted-high-contrast: ${ink.mutedForeground};`);
    }
  });

  it("follows a live system appearance change while set to follow the system, and stops listening when it is not", () => {
    const listeners = new Set<() => void>();
    const query = {
      matches: false,
      addEventListener: vi.fn((_type: "change", listener: () => void) => listeners.add(listener)),
      removeEventListener: vi.fn((_type: "change", listener: () => void) =>
        listeners.delete(listener),
      ),
    };
    // Only the appearance query is under test; the contrast query keeps its
    // own listener, so it answers from a separate object.
    const otherQuery = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal(
      "matchMedia",
      vi.fn((media: string) => (media === "(prefers-color-scheme: dark)" ? query : otherQuery)),
    );
    const root = document.documentElement;
    const switchSystemAppearance = (dark: boolean) =>
      act(() => {
        query.matches = dark;
        for (const listener of listeners) listener();
      });
    try {
      const result = render(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "system" }}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(root.dataset.octantThemeMode).toBe("light");

      switchSystemAppearance(true);
      expect(root.dataset.octantThemeMode).toBe("dark");
      switchSystemAppearance(false);
      expect(root.dataset.octantThemeMode).toBe("light");

      result.rerender(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "light" }}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(listeners.size).toBe(0);
      switchSystemAppearance(true);
      expect(root.dataset.octantThemeMode).toBe("light");

      result.rerender(
        <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "system" }}>
          <div>Theme content</div>
        </ThemeSettingsProvider>,
      );
      expect(root.dataset.octantThemeMode).toBe("dark");
      result.unmount();
      expect(listeners.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
