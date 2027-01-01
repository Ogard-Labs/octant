import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { resolveThemePresetTokens, THEME_PRESETS } from "@octant/theme";
import { contrastRatio } from "@octant/theme/color";
import { paintedRoles, workspaceSurfaces } from "@octant/theme/contrast";
import { describe, expect, it } from "vitest";
import { FIRST_RUN_SCENERY, printFirstRunPicture } from "./firstRunScenery";

/** Where first-run.css sets the name and the steps, as left, top, right, bottom. */
const PLACES = [
  {
    width: 402,
    height: 600,
    ends: "side",
    words: [
      [32, 72, 170, 140],
      [32, 440, 136, 576],
    ],
  },
  {
    width: 402,
    height: 474,
    ends: "side",
    words: [
      [32, 72, 170, 140],
      [32, 314, 136, 450],
    ],
  },
  {
    width: 771,
    height: 120,
    ends: "foot",
    words: [
      [24, 20, 260, 46],
      [24, 70, 400, 98],
    ],
  },
] as const;

/** A letter's height in dots: what the eye takes in at once behind a stroke. */
const LETTER = 5;

/** About the tone of the panel itself, which is near white or near black in every theme. */
const PANEL = { dark: 32, light: 252 } as const;

const hex = (channels: ReadonlyArray<number>) =>
  `#${channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

describe("the first start's picture", () => {
  it.each(AppBackgroundLandscape.literals)(
    "keeps the name and the steps readable over %s, in every theme",
    (kind) => {
      const faint: string[] = [];
      for (const mode of ["dark", "light"] as const) {
        const inks = THEME_PRESETS.map(({ id }) => {
          const tokens = resolveThemePresetTokens(id, mode);
          return paintedRoles(tokens, workspaceSurfaces(tokens, mode), mode)["text-primary"] ?? "";
        });
        for (const { words, ...place } of PLACES) {
          const { cell } = FIRST_RUN_SCENERY.effect;
          const { columns, rgba } = printFirstRunPicture({
            scenery: { ...FIRST_RUN_SCENERY, landscape: { kind, strength: 1, grey: false } },
            dark: mode === "dark",
            dot: cell,
            ...place,
          });
          const tones = new Set<string>();
          for (const [left, top, right, bottom] of words) {
            for (let y = Math.floor(top / cell); y < bottom / cell; y += LETTER) {
              for (let x = Math.floor(left / cell); x < right / cell; x += LETTER) {
                const sum = [0, 0, 0];
                for (let dot = 0; dot < LETTER * LETTER; dot += 1) {
                  const at = ((y + Math.floor(dot / LETTER)) * columns + x + (dot % LETTER)) * 4;
                  // The panel shows through as much of a dot as is not there.
                  const drawn = (rgba[at + 3] ?? 0) / 255;
                  for (const channel of [0, 1, 2])
                    sum[channel]! += drawn * (rgba[at + channel] ?? 0) + (1 - drawn) * PANEL[mode];
                }
                tones.add(hex(sum.map((value) => value / LETTER ** 2)));
              }
            }
          }
          for (const tone of tones) {
            const contrast = Math.min(...inks.map((ink) => contrastRatio(ink, tone)));
            if (contrast < 4.5) faint.push(`${mode} ${place.ends} ${tone} ${contrast.toFixed(1)}`);
          }
        }
      }
      expect(faint).toEqual([]);
    },
  );

  it("thins out to nothing where the page begins", () => {
    const { columns, rgba, rows } = printFirstRunPicture({
      scenery: FIRST_RUN_SCENERY,
      dark: true,
      dot: 4,
      width: 402,
      height: 600,
      ends: "side",
    });
    const drawn = (column: number) =>
      Array.from({ length: rows }, (_, row) =>
        rgba.slice((row * columns + column) * 4, (row * columns + column + 1) * 4),
      ).filter((dot) => dot.some((channel) => channel > 0)).length / rows;
    expect(drawn(0)).toBe(1);
    expect(drawn(Math.floor(columns / 2))).toBeGreaterThan(0.9);
    expect(drawn(columns - 1)).toBeLessThan(0.1);
  });
});
