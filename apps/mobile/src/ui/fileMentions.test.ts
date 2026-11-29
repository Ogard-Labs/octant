import { describe, expect, it } from "vitest";
import { MAX_FILE_MENTIONS_PER_TURN } from "@octant/contracts";
import {
  activeFileMentionQuery,
  applyFileMention,
  pruneFileMentionPaths,
  recordFileMentionPath,
} from "./fileMentions";

describe("composer @ file mention detection and insertion", () => {
  it("recognizes @ at the start of a draft and after whitespace", () => {
    expect(activeFileMentionQuery("@")).toEqual({ start: 0, end: 1, query: "" });
    expect(activeFileMentionQuery("Review @src/App")).toEqual({
      start: 7,
      end: 15,
      query: "src/App",
    });
    expect(activeFileMentionQuery("line one\n@README")).toEqual({
      start: 9,
      end: 16,
      query: "README",
    });
  });

  it("ignores email addresses and tokens already finished with a space", () => {
    expect(activeFileMentionQuery("send to alex@example.com")).toBeUndefined();
    expect(activeFileMentionQuery("Check @src/App.tsx please")).toBeUndefined();
    expect(activeFileMentionQuery("plain text")).toBeUndefined();
  });

  it("inserts the chosen relative path with a trailing space without disturbing surrounding words", () => {
    const draft = "Check @app and fix it";
    const active = activeFileMentionQuery(draft, 10);
    expect(active).toEqual({ start: 6, end: 10, query: "app" });
    if (active === undefined) throw new Error("Expected active mention");
    expect(applyFileMention(draft, active, "src/App.tsx")).toBe("Check @src/App.tsx and fix it");
    expect(applyFileMention("Check @app", { start: 6, end: 10, query: "app" }, "src/App.tsx")).toBe(
      "Check @src/App.tsx ",
    );
  });

  it("records unique picked paths up to the contract limit and prunes paths removed from the draft", () => {
    let paths: ReadonlyArray<string> = [];
    paths = recordFileMentionPath(paths, "src/App.tsx");
    paths = recordFileMentionPath(paths, "src/App.tsx");
    paths = recordFileMentionPath(paths, "README.md");
    expect(paths).toEqual(["src/App.tsx", "README.md"]);

    expect(pruneFileMentionPaths("Check @src/App.tsx and @README.md.", paths)).toEqual([
      "src/App.tsx",
      "README.md",
    ]);
    // Deleting or editing one token drops only that path.
    expect(pruneFileMentionPaths("Check @src/App.ts and @README.md", paths)).toEqual(["README.md"]);
    expect(pruneFileMentionPaths("Check src/App.tsx only", paths)).toEqual([]);

    let capped: ReadonlyArray<string> = [];
    for (let i = 0; i < MAX_FILE_MENTIONS_PER_TURN + 3; i += 1) {
      capped = recordFileMentionPath(capped, `file-${i}.ts`);
    }
    expect(capped).toHaveLength(MAX_FILE_MENTIONS_PER_TURN);
  });
});
