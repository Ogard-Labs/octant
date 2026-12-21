import { describe, expect, it } from "vitest";
import { projectMarks, projectNameMatches } from "./SidebarSearchResultsList";

describe("a search result's Project name", () => {
  it("marks where each word searched for stands in it, whatever its case", () => {
    expect(projectNameMatches("Canvas fixtures", "canvas")).toEqual([{ start: 0, end: 6 }]);
    expect(projectNameMatches("Canvas fixtures", "fix can")).toEqual([
      { start: 0, end: 3 },
      { start: 7, end: 10 },
    ]);
  });

  it("marks nothing in a name the words do not reach", () => {
    expect(projectNameMatches("Canvas fixtures", "deck")).toEqual([]);
    expect(projectNameMatches("Canvas fixtures", "  ")).toEqual([]);
  });

  it("is marked only on a row that matched nothing else, so a mark says why the row is listed", () => {
    const row = { folderLabel: "Canvas fixtures", titleMatches: [], lines: [] };
    expect(projectMarks(row, "canvas")).toEqual([{ start: 0, end: 6 }]);
    expect(projectMarks({ ...row, titleMatches: [{ start: 0, end: 6 }] }, "canvas")).toEqual([]);
    expect(
      projectMarks(
        { ...row, lines: [{ text: "a Canvas beside", matchRanges: [{ start: 2, end: 8 }] }] },
        "canvas",
      ),
    ).toEqual([]);
  });
});
