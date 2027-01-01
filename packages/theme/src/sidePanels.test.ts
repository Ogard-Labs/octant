import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import { contrastRatio, luminanceContrast, parseHexColor, relativeLuminance } from "./color";
import { mixHex, paintedRoles, workspaceSurfaces } from "./contrast";
import { frostOf } from "./frost";
import { printLandscape } from "./landscape";
import { resolveThemePresetTokens, THEME_PRESETS } from "./presets";
import { extremesOf, type PictureExtremes } from "./readingVeil";
import { SIDE_COAT, sidePanels } from "./sidePanels";

const MODES = ["dark", "light"] as const;
type Mode = (typeof MODES)[number];

const THEMES = THEME_PRESETS.flatMap(({ id }) =>
  MODES.map((mode) => {
    const tokens = resolveThemePresetTokens(id, mode);
    const surfaces = workspaceSurfaces(tokens, mode);
    const painted = paintedRoles(tokens, surfaces, mode);
    return { name: `${id} ${mode}`, mode, page: surfaces.base, painted };
  }),
);
const theme = (name: string) => {
  const found = THEMES.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`No theme is called ${name}.`);
  return found;
};
const DARK = theme("system dark");

/** The deep sea by night and by day: pictures that are nearly one colour. */
const NIGHT: PictureExtremes = ["#082438", "#134562"];
const DAY: PictureExtremes = ["#93bdc2", "#f2fbf8"];
/** One that is as bright as a picture gets, and as dark. */
const SNOW: PictureExtremes = ["#101010", "#ffffff"];

/** How light the theme's panel is over each of these pixels, where `ink` lies on it at `share`. */
const panelOver = (
  rgba: Uint8ClampedArray,
  painted: Readonly<Record<string, string>>,
  coat: number,
  share: number,
): ReadonlyArray<number> => {
  const [tone, ink] = ["sidebar", "text-strong"].map((role) => parseHexColor(painted[role] ?? ""));
  const at = (index: number, channel: "r" | "g" | "b"): number => {
    const glass = (tone?.[channel] ?? 0) * (coat / 100) + (rgba[index] ?? 0) * (1 - coat / 100);
    return glass * (1 - share) + (ink?.[channel] ?? 0) * share;
  };
  return Array.from({ length: rgba.length / 4 }, (_, pixel) =>
    relativeLuminance({
      r: at(pixel * 4, "r"),
      g: at(pixel * 4 + 1, "g"),
      b: at(pixel * 4 + 2, "b"),
    }),
  );
};

describe("the panels beside the stage, over a picture's frost", () => {
  it.each(AppBackgroundLandscape.literals)(
    "keep every word at 4.5:1 and every mark at 3:1 on every spot of %s, in every theme",
    (kind) => {
      const prints = new Map(
        MODES.map((mode: Mode) => [
          mode,
          printLandscape({
            kind,
            pose: "whole",
            dark: mode === "dark",
            grey: false,
            width: 1200,
            height: 720,
            composed: 396,
            sky: 324,
            waits: true,
            cell: 4,
            levels: 8,
          }),
        ]),
      );
      for (const { name, mode, page, painted } of THEMES) {
        const print = prints.get(mode);
        if (print === undefined) throw new Error(`Nothing is drawn for ${mode}.`);
        const { rgba } = frostOf(print, 4, { mode, page });
        for (const asked of [SIDE_COAT.thinnest, SIDE_COAT.rests]) {
          const { coat, inks } = sidePanels(extremesOf(rgba), { mode, painted }, asked);
          // A control's tint and a switch's tray, and the open row with a thread at work in it.
          for (const [share, roles] of [
            [0, Object.keys(inks)],
            [0.07, Object.keys(inks)],
            [0.095, ["progress-text"]],
          ] as const) {
            const panel = panelOver(rgba, painted, coat, share);
            const worst = mode === "dark" ? Math.max(...panel) : Math.min(...panel);
            const contrast = (color: string) =>
              luminanceContrast(relativeLuminance(parseHexColor(color)), worst);
            const where = `${name} at ${String(coat)}% under ${String(share * 100)}% of the ink`;
            for (const role of roles)
              expect(contrast(inks[role] ?? ""), `${role}, ${where}`).toBeGreaterThanOrEqual(4.45);
            if (share > 0) continue;
            for (const [role, color] of Object.entries(painted))
              if (role.startsWith("palette-"))
                expect(contrast(color), `${role}, ${where}`).toBeGreaterThanOrEqual(2.95);
          }
        }
      }
    },
  );

  it("are as thin as Glass asks, and thicker only where a picture is too bright for the words", () => {
    expect(sidePanels(NIGHT, DARK).coat).toBe(SIDE_COAT.rests);
    expect(sidePanels(NIGHT, DARK, 36).coat).toBe(36);
    expect(sidePanels(NIGHT, DARK, SIDE_COAT.thickest).coat).toBe(SIDE_COAT.thickest);
    const snow = sidePanels(SNOW, DARK).coat;
    expect(snow).toBeGreaterThan(SIDE_COAT.rests);
    expect(snow).toBeLessThanOrEqual(SIDE_COAT.thickest);
  });

  it("never take the whole picture away for an ink a person set too faint to read anywhere", () => {
    const painted = { ...DARK.painted, "text-secondary": DARK.painted.sidebar ?? "" };
    expect(sidePanels(NIGHT, { mode: "dark", painted }).coat).toBe(95);
  });

  it("are thicker over a picture drawn fainter, whose frost is made of the whole of it", () => {
    expect(sidePanels(NIGHT, DARK, SIDE_COAT.rests, 0.5).coat).toBe(75);
    expect(sidePanels(NIGHT, DARK, SIDE_COAT.rests, 0).coat).toBe(100);
  });

  it("are measured where the picture troubles their words most: its lightest spot in dark, its darkest in light", () => {
    const tone = (name: string) => theme(name).painted.sidebar ?? "";
    expect(sidePanels(NIGHT, DARK).ground).toBe(mixHex(NIGHT[1], tone("system dark"), 0.5));
    expect(sidePanels(DAY, theme("system light")).ground).toBe(
      mixHex(DAY[0], tone("system light"), 0.5),
    );
  });

  it("leave an ink that reads as the theme has it, and keep the quietest a step under the second", () => {
    const { ground, inks } = sidePanels(NIGHT, DARK);
    expect(inks["accent-text"]).toBe(DARK.painted["accent-text"]);
    expect(inks["success-text"]).toBe(DARK.painted["success-text"]);
    const [secondary, muted] = ["text-secondary", "text-muted"].map((role) =>
      contrastRatio(inks[role] ?? "", ground),
    );
    expect(secondary).toBeGreaterThan((muted ?? 0) + 1);
  });
});
