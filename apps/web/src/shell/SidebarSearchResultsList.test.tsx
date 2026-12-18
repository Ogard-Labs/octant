import { describe, expect, it } from "vitest";
import { projectNameMatches } from "./SidebarSearchResultsList";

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
});
