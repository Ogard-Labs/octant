import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { contrastRatio } from "@octant/theme/color";
import { FILE_MARKS, type FileMark, type FileMarkHue } from "@octant/theme/file-marks";
import { describe, expect, it, vi } from "vitest";
import { landscapeSheet } from "../../design-system/landscape";
import type { MobileThemePresetId } from "../../design-system/themeTypes";
import { colorsForScheme, MOBILE_THEME_PRESETS } from "../../design-system/tokens";

vi.mock("react-native", () => ({ Image: () => null }));
vi.mock("./Icon", () => ({ Icon: () => null }));
vi.mock("../../design-system", () => ({ useTheme: () => ({}) }));

import { fileHue } from "./FileMark";

const HUES = [...new Set(Object.values(FILE_MARKS).flatMap(([hue]) => hue ?? []))] as FileMarkHue[];

describe("the mark of a file on the phone", () => {
  it("is the desktop's drawing, except where that carries a notice", () => {
    const source = readFileSync(resolve("../web/public/file-marks.svg"), "utf8");
    const noticed = (/From Octicons \(MIT[^:]*:([^]*?)\n\n/.exec(source)?.[1] ?? "")
      .split(",")
      .map((id) => id.trim());
    expect(noticed).toContain("image");
    const drawn = readdirSync(resolve("assets/files")).map((file) => file.replace(/\.png$/, ""));
    const free = (Object.keys(FILE_MARKS) as FileMark[]).filter((id) => !noticed.includes(id));
    expect(drawn.sort()).toEqual(free.sort());
  });

  it.each(["dark", "light"] as const)(
    "stands clear of everything it is listed on in %s",
    (scheme) => {
      const faint: Array<string> = [];
      for (const { id } of MOBILE_THEME_PRESETS) {
        const colors = colorsForScheme(scheme, "colour", undefined, {
          presetId: String(id) as MobileThemePresetId,
        });
        const grounds = [
          colors.canvas,
          colors.sidebar,
          colors.surfaceSolid,
          colors.surfaceElevatedSolid,
          colors.control,
          ...AppBackgroundLandscape.literals.flatMap((kind) =>
            landscapeSheet(
              { kind, cell: 4, dark: scheme === "dark", grey: false, page: colors.canvas },
              colors.textTertiary,
            ),
          ),
        ];
        for (const hue of HUES)
          for (const ground of grounds) {
            const ratio = contrastRatio(fileHue(hue, colors, scheme), ground);
            if (ratio < 3) faint.push(`${String(id)} ${hue} ${ground} ${ratio.toFixed(2)}`);
          }
      }
      expect(faint).toEqual([]);
    },
  );
});
