import { describe, expect, it } from "vitest";
import { findTerminalLinks, logicalLine, osc8LinkTarget } from "./terminalLinks";

const targets = (line: string) => findTerminalLinks(line).map((link) => link.target);

describe("terminal links", () => {
  it("finds a URL and leaves its trailing full stop out", () => {
    const line = "Docs are at https://example.com/guide/start. Read them.";
    const [link] = findTerminalLinks(line);

    expect(link?.target).toEqual({ kind: "url", url: "https://example.com/guide/start" });
    expect(line.slice(link?.start, link?.end)).toBe("https://example.com/guide/start");
    // A closing bracket the address did not open is not part of it.
    expect(targets("(see https://example.com/a_(b))")).toEqual([
      { kind: "url", url: "https://example.com/a_(b)" },
    ]);
  });

  it("finds a relative path with a line and a column", () => {
    expect(targets("src/app.ts:42:7 - error TS2322")).toEqual([
      { kind: "path", file: { path: "src/app.ts", line: 42, column: 7 } },
    ]);
    expect(targets("at ./lib/run.js(12,3)")).toEqual([
      { kind: "path", file: { path: "./lib/run.js", line: 12, column: 3 } },
    ]);
    expect(targets('  File "/home/me/tool.py", line 9, in main')).toEqual([
      { kind: "path", file: { path: "/home/me/tool.py", line: 9 } },
    ]);
    expect(targets("Makefile:12: recipe failed")).toEqual([
      { kind: "path", file: { path: "Makefile", line: 12 } },
    ]);
    expect(targets("scripts/release:30: unbound variable")).toEqual([
      { kind: "path", file: { path: "scripts/release", line: 30 } },
    ]);
  });

  it("leaves prose, versions and bare names unlinked", () => {
    expect(targets("read and/or write index.ts at version 1.2.3, v2.0 or example.com.")).toEqual(
      [],
    );
    expect(targets("at 10/20:30 the run/stop step ended")).toEqual([]);
  });

  it("finds a path that wraps across two rows", () => {
    const first = [..."error in src/comp"];
    const second = [..."onents/Card.tsx:8 here"];
    const line = logicalLine([first, second]);
    const [link] = findTerminalLinks(line.text);

    expect(link?.target).toEqual({
      kind: "path",
      file: { path: "src/components/Card.tsx", line: 8 },
    });
    expect(line.cellOf(link?.start ?? -1)).toEqual({ row: 0, column: 9 });
    expect(line.cellOf((link?.end ?? 0) - 1)).toEqual({ row: 1, column: 16 });
  });

  it("counts a wide character as the cells it was drawn in", () => {
    // A wide character holds two cells; the second is empty.
    const line = logicalLine([["界", "", " ", ..."a/b.ts"]]);
    const [link] = findTerminalLinks(line.text);

    expect(line.cellOf(link?.start ?? -1)).toEqual({ row: 0, column: 3 });
  });

  it("leaves a Windows path as text rather than opening part of it", () => {
    for (const line of [
      "C:/x/y.ts",
      "C:\\x\\y.ts:3",
      "at D:\\a\\src\\app.ts(4,2)",
      "C:/x/y.ts:12",
      'File "C:\\x\\y.py", line 3',
      'File "C:/x/y.py", line 3',
    ]) {
      expect(findTerminalLinks(line)).toEqual([]);
    }
    // A path after a space or a bracket is still one.
    expect(findTerminalLinks("(src/app.ts:4)").map((link) => link.target)).toEqual([
      { kind: "path", file: { path: "src/app.ts", line: 4 } },
    ]);
  });

  it("finds every link in a line that names thousands of paths, in order", () => {
    const line = Array.from({ length: 5_000 }, (_, index) => `src/f${index}.ts:1`).join(" ");
    const links = findTerminalLinks(`https://example.com/a ${line} "lib/x.py", line 3`);

    expect(links).toHaveLength(5_002);
    expect(links.map((link) => link.start)).toEqual(
      links.map((link) => link.start).toSorted((left, right) => left - right),
    );
    expect(links[0]?.target).toEqual({ kind: "url", url: "https://example.com/a" });
    expect(links.at(-1)?.target).toEqual({ kind: "path", file: { path: "lib/x.py", line: 3 } });
  });

  it("an OSC 8 target is a link only for the web or a file on this computer", () => {
    expect(osc8LinkTarget("https://example.com/x", "mac")).toEqual({
      kind: "url",
      url: "https://example.com/x",
    });
    expect(osc8LinkTarget("file:///Users/me/notes.md", "mac")).toEqual({
      kind: "path",
      file: { path: "/Users/me/notes.md" },
    });
    expect(osc8LinkTarget("file://mac/Users/me/notes.md", "MAC")).toEqual({
      kind: "path",
      file: { path: "/Users/me/notes.md" },
    });
    for (const target of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "vscode://file/x",
      "file://elsewhere/etc/passwd",
      "not a url",
    ]) {
      expect(osc8LinkTarget(target, "mac")).toBeUndefined();
    }
    // A drive letter stays text, as it does printed: read as a POSIX path it
    // would name /C:/x/y.ts, a file that is not the one meant.
    expect(osc8LinkTarget("file:///C:/x/y.ts", "mac")).toBeUndefined();
    // A login on a server has no host name here: its file links name the server's files.
    expect(osc8LinkTarget("file:///Users/me/notes.md", undefined)).toBeUndefined();
  });
});
