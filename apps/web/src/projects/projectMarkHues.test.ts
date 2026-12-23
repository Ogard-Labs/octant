import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeProjectId, decodeUtcTimestamp, type ProjectColor } from "@octant/contracts";
import { contrastRatio, oklabDistance, oklchToHex } from "@octant/theme/color";
import { paintedRoles, workspaceSurfaces } from "@octant/theme/contrast";
import { THEME_PRESETS } from "@octant/theme";
import { describe, expect, it } from "vitest";
import {
  ASSIGNED_PROJECT_HUES,
  PROJECT_COLOR_HUES,
  fallbackProjectHue,
  projectMarkHues,
} from "./projectMarkHues";

const project = (index: number, extra: { readonly color?: ProjectColor } = {}) => ({
  id: decodeProjectId(`20000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
  type: "code" as const,
  createdAt: decodeUtcTimestamp(`2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`),
  ...extra,
});
const projects = (count: number) => Array.from({ length: count }, (_, index) => project(index));

/** The one fill every mark is painted with, read from the sheet that paints it. */
function markFill(hue: number): string {
  const css = readFileSync(join(process.cwd(), "src/styles/shell.css"), "utf8");
  const [, l, c] =
    css.match(/--project-mark-fill:\s*oklch\(([\d.]+) ([\d.]+) var\(--project-mark-hue\)\)/) ?? [];
  expect(css.match(/--project-mark-fill:/g)).toHaveLength(1);
  return oklchToHex({ l: Number(l), c: Number(c), h: hue });
}

describe("a Project mark's colour", () => {
  it("repeats no hue until every one stands on a Project", () => {
    const hues = projectMarkHues(projects(21));
    const list = projects(21).map((entry) => hues.get(String(entry.id)));
    for (const start of [0, 7, 14]) {
      expect(new Set(list.slice(start, start + 7)).size).toBe(ASSIGNED_PROJECT_HUES.length);
    }
  });

  it("keeps every older Project's hue when one is added, whatever order the list comes in", () => {
    const before = projectMarkHues(projects(9));
    const after = projectMarkHues([...projects(10)].reverse());
    for (const [id, hue] of before) expect(after.get(id)).toBe(hue);
  });

  it("draws the colour a person picked, and leaves every other Project's as it was", () => {
    const picked = projects(9).map((entry, index) =>
      index === 4 ? project(4, { color: "yellow" }) : entry,
    );
    const before = projectMarkHues(projects(9));
    const after = projectMarkHues(picked);
    for (const entry of projects(9)) {
      const id = String(entry.id);
      expect(after.get(id)).toBe(
        id === String(picked[4]?.id) ? PROJECT_COLOR_HUES.yellow : before.get(id),
      );
    }
  });

  it("assigns no orange or yellow, which read as held, to a listed or an unlisted Project", () => {
    const assigned = [
      ...projectMarkHues(projects(28)).values(),
      ...Array.from({ length: 500 }, (_, index) => fallbackProjectHue(`project-${index}`)),
    ];
    expect(assigned.filter((hue) => hue > 40 && hue < 125)).toEqual([]);
  });

  it("assigns hues a person can tell apart", () => {
    const fills = ASSIGNED_PROJECT_HUES.map(markFill);
    for (const [index, fill] of fills.entries()) {
      for (const other of fills.slice(index + 1)) {
        expect(oklabDistance(fill, other), `${fill} and ${other}`).toBeGreaterThan(0.06);
      }
    }
  });

  it("keeps the letters readable, and the mark clear of the page and the sidebar of every theme", () => {
    const hues = [...ASSIGNED_PROJECT_HUES, ...Object.values(PROJECT_COLOR_HUES)];
    for (const fill of hues.map(markFill)) {
      expect(contrastRatio("#ffffff", fill), fill).toBeGreaterThanOrEqual(4.5);
      for (const preset of THEME_PRESETS) {
        for (const mode of preset.supportedModes) {
          const tokens = preset.tokens[mode] ?? {};
          const surfaces = workspaceSurfaces(tokens, mode, { presetId: String(preset.id) });
          const painted = paintedRoles(tokens, surfaces, mode);
          for (const role of ["workspace", "sidebar"]) {
            expect(
              contrastRatio(fill, painted[role] ?? ""),
              `${fill} on ${preset.id} ${mode} ${role}`,
            ).toBeGreaterThanOrEqual(mode === "light" ? 3 : 2);
          }
        }
      }
    }
  });
});
