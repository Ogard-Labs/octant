import { describe, expect, it } from "vitest";
import { FILE_MARKS, fileMarkOf, type FileMark } from "./fileMarks";

const marks = Object.keys(FILE_MARKS) as FileMark[];

describe("what a file is known by", () => {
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
});
