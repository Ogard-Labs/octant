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
import { FILE_MARKS, fileMarkOf, type FileMark } from "./fileMarks";

const web = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const marks = Object.keys(FILE_MARKS) as FileMark[];

describe("the marks of files", () => {
  it("has one drawing for every mark, and no drawing without a mark", () => {
    const drawn = [...web("public/file-marks.svg").matchAll(/<symbol id="([^"]+)"/g)].map(
      ([, id]) => id,
    );
    expect(drawn).toEqual(marks);
  });

  it("gives every name to one mark only", () => {
    const names = marks.flatMap((mark) => FILE_MARKS[mark][1].split(" ").filter(Boolean));
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
    expect(names.filter((name) => name !== name.toLowerCase())).toEqual([]);
  });

  it("knows a file by its whole name, then its beginning, then its ending", () => {
    const expected: ReadonlyArray<readonly [string, FileMark]> = [
      ["apps/web/src/app.ts", "typescript"],
      ["View.tsx", "react"],
      ["tsconfig.base.json", "typescript"],
      ["settings.json", "json"],
      ["package.json", "npm"],
      ["bun.lock", "bun"],
      ["other.lock", "lock"],
      ["vite.config.ts", "vite"],
      ["vitest.config.ts", "vitest"],
      [".github/workflows/ci.yml", "yaml"],
      ["Dockerfile", "docker"],
      ["Dockerfile.dev", "docker"],
      ["dockerfileParser.ts", "typescript"],
      [".gitignore", "git"],
      [".env.local", "key"],
      ["AGENTS.md", "agent"],
      ["README.md", "markdown"],
      ["LICENSE", "licence"],
      ["license.ts", "typescript"],
      ["logo.PNG", "image"],
      ["report.final.pdf", "pdf"],
      ["Makefile", "shell"],
      ["ts", "file"],
      ["unknown.xyz", "file"],
      ["", "file"],
    ];
    for (const [path, mark] of expected) expect(fileMarkOf(path), path).toBe(mark);
  });

  it("stands clear of the page in every bundled theme", () => {
    // The lift a light page gives a mark is written once, in the stylesheet.
    const lift = /oklch\(from var\(--hue\) calc\(l \+ ([\d.]+)\) calc\(c \* ([\d.]+)\) h\)/.exec(
      web("src/styles/colour.css"),
    );
    expect(lift).not.toBeNull();
    const [lightness, chroma] = [Number(lift?.[1]), Number(lift?.[2])];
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
