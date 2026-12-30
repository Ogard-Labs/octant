import { describe, expect, it } from "vitest";
import { groupedCanvasMenu } from "./canvasOverflowMenu";

describe("groupedCanvasMenu", () => {
  it("groups the rows, gives each an icon, and draws no line before the first", () => {
    const rows = groupedCanvasMenu(
      ["share", "design-system", "export", "comments", "copy-html"].map((value) => ({
        label: value,
        value,
      })),
    );
    expect(rows.map((row) => `${row.startsGroup === true ? "| " : ""}${row.value}`)).toEqual([
      "comments",
      "| design-system",
      "| export",
      "copy-html",
      "| share",
    ]);
    expect(rows.every((row) => row.icon !== undefined)).toBe(true);
  });

  it("loses no row it does not know", () => {
    expect(groupedCanvasMenu([{ label: "New", value: "new" }])).toEqual([
      { label: "New", value: "new" },
    ]);
  });
});
