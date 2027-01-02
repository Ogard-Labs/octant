import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  contrastRatio,
  getDefaultToken,
  hexToOklch,
  oklchToHex,
  THEME_PRESETS,
} from "@octant/theme";
import { describe, expect, it } from "vitest";
import { FILE_MARKS, LIGHT_PAGE_LIFT, type FileMark } from "@octant/theme/file-marks";

const web = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const marks = Object.keys(FILE_MARKS) as FileMark[];

describe("the marks of files", () => {
  it("has one drawing for every mark, and no drawing without a mark", () => {
    const drawn = [...web("public/file-marks.svg").matchAll(/<symbol id="([^"]+)"/g)].map(
      ([, id]) => id,
    );
    expect(drawn).toEqual(marks);
  });

  it("stands clear of the page in every bundled theme", () => {
    // The stylesheet writes out the lift that the phone reads from the table.
    // Only the side panels' glass takes it back (theme/translucencyContract.test.ts).
    const lift =
      /oklch\(from var\(--hue\) calc\(l \+ var\(--file-mark-lift, ([\d.]+)\)\) calc\(c \* ([\d.]+)\) h\)/.exec(
        web("src/styles/colour.css"),
      );
    expect(lift).not.toBeNull();
    const [lightness, chroma] = [Number(lift?.[1]), Number(lift?.[2])];
    expect([lightness, chroma]).toEqual([LIGHT_PAGE_LIFT.l, LIGHT_PAGE_LIFT.c]);
    const hues = [...new Set(marks.flatMap((mark) => FILE_MARKS[mark][0] ?? []))];
    expect(hues).toHaveLength(8);
    for (const preset of THEME_PRESETS) {
      for (const mode of preset.supportedModes) {
        const token = (id: string) => preset.tokens[mode]?.[id] ?? getDefaultToken(id, mode);
        for (const hue of hues) {
          const ink = token(`palette-${hue}`);
          const { l, c, h } = hexToOklch(ink);
          const drawn = mode === "light" ? oklchToHex({ l: l + lightness, c: c * chroma, h }) : ink;
          expect(
            contrastRatio(drawn, token("workspace")),
            `${preset.id} ${mode} ${hue}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });
});
