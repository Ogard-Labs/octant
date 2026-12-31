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
  PROJECT_MARK_SCENES,
  fallbackProjectMarkLook,
  projectMarkLooks,
} from "./projectMarkLook";

const project = (index: number, extra: { readonly color?: ProjectColor } = {}) => ({
  id: decodeProjectId(`20000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
  type: "code" as const,
  createdAt: decodeUtcTimestamp(new Date(Date.UTC(2026, 0, index + 1)).toISOString()),
  ...extra,
});
const projects = (count: number) => Array.from({ length: count }, (_, index) => project(index));

const CSS = readFileSync(join(process.cwd(), "src/styles/shell.css"), "utf8");

/** The one sky every mark is painted with, read from the sheet that paints it. */
function markFill(hue: number): string {
  const [, l, c] =
    CSS.match(/--project-mark-fill:\s*oklch\(([\d.]+) ([\d.]+) var\(--project-mark-hue\)\)/) ?? [];
  expect(CSS.match(/--project-mark-fill:/g)).toHaveLength(1);
  return oklchToHex({ l: Number(l), c: Number(c), h: hue });
}

/** The sun on that sky. */
function markSun(hue: number): string {
  const [, l, c] =
    CSS.match(
      /--project-mark-sun:\s*oklch\(from var\(--project-mark-fill\) ([\d.]+) ([\d.]+) h\)/,
    ) ?? [];
  return oklchToHex({ l: Number(l), c: Number(c), h: hue });
}

describe("a Project mark's look", () => {
  it("repeats no hue until every one stands on a Project", () => {
    const looks = projectMarkLooks(projects(21));
    const list = projects(21).map((entry) => looks.get(String(entry.id))?.hue);
    for (const start of [0, 7, 14]) {
      expect(new Set(list.slice(start, start + 7)).size).toBe(ASSIGNED_PROJECT_HUES.length);
    }
  });

  it("gives Projects of one hue landscapes of their own", () => {
    const count = ASSIGNED_PROJECT_HUES.length * PROJECT_MARK_SCENES.length;
    const looks = [...projectMarkLooks(projects(count)).values()];
    expect(new Set(looks.map((look) => `${look.hue} ${look.scene}`)).size).toBe(count);
  });

  it("draws every landscape a Project can get", () => {
    // The first one is what a mark shows with no rule of its own.
    const [plain, ...others] = PROJECT_MARK_SCENES;
    const drawn = [...CSS.matchAll(/\.project-mark\[data-scene="([^"]+)"\]/g)].map(
      (match) => match[1],
    );
    expect(new Set(drawn)).toEqual(new Set(others));
    expect(drawn).not.toContain(plain);
  });

  it("keeps every older Project's look when one is added, whatever order the list comes in", () => {
    const before = projectMarkLooks(projects(9));
    const after = projectMarkLooks([...projects(10)].reverse());
    for (const [id, look] of before) expect(after.get(id)).toEqual(look);
  });

  it("draws the colour a person picked, and leaves every other Project's as it was", () => {
    const picked = projects(9).map((entry, index) =>
      index === 4 ? project(4, { color: "yellow" }) : entry,
    );
    const before = projectMarkLooks(projects(9));
    const after = projectMarkLooks(picked);
    for (const entry of projects(9)) {
      const id = String(entry.id);
      const own = before.get(id);
      expect(after.get(id)).toEqual(
        id === String(picked[4]?.id) ? { ...own, hue: PROJECT_COLOR_HUES.yellow } : own,
      );
    }
  });

  it("assigns no orange or yellow, which read as held, to a listed or an unlisted Project", () => {
    const assigned = [
      ...projectMarkLooks(projects(28)).values(),
      ...Array.from({ length: 500 }, (_, index) => fallbackProjectMarkLook(`project-${index}`)),
    ];
    expect(assigned.filter((look) => look.hue > 40 && look.hue < 125)).toEqual([]);
  });

  it("assigns hues a person can tell apart", () => {
    const fills = ASSIGNED_PROJECT_HUES.map(markFill);
    for (const [index, fill] of fills.entries()) {
      for (const other of fills.slice(index + 1)) {
        expect(oklabDistance(fill, other), `${fill} and ${other}`).toBeGreaterThan(0.06);
      }
    }
  });

  it("keeps the sun clear of its sky, and the mark clear of the page and the sidebar of every theme", () => {
    const hues = [...ASSIGNED_PROJECT_HUES, ...Object.values(PROJECT_COLOR_HUES)];
    for (const hue of hues) {
      const fill = markFill(hue);
      expect(contrastRatio(markSun(hue), fill), fill).toBeGreaterThanOrEqual(3);
      for (const preset of THEME_PRESETS) {
        for (const mode of preset.supportedModes) {
          const tokens = preset.tokens[mode] ?? {};
          const surfaces = workspaceSurfaces(tokens, mode);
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
