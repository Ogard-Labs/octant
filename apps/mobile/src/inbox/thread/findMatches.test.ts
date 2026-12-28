import { describe, expect, it } from "vitest";
import { findThreadMatches } from "./findMatches";

describe("Find in thread", () => {
  const rows = [
    { key: "above" },
    { key: "work:7", findText: ["Check [A].", "[A] and [a]"] },
    { key: "chat:9", findText: ["Åpne", undefined] },
  ];
  it("treats punctuation literally and finds individual occurrences across prompts and replies", () => {
    const hits = findThreadMatches(rows, "[a]").matches;
    expect(hits.map((hit) => hit.match)).toEqual(["[A]", "[A]", "[a]"]);
    expect(new Set(hits.map((hit) => hit.id)).size).toBe(3);
    expect(findThreadMatches(rows, "  åpne ").matches[0]?.rowKey).toBe("chat:9");
    expect(findThreadMatches(rows, "  ").matches).toHaveLength(0);
  });
  it("keeps the selected match stable after loading an earlier page", () => {
    const before = findThreadMatches(rows, "a").matches;
    const later = findThreadMatches([{ key: "before", findText: ["a"] }, ...rows], "a").matches;
    expect(later.slice(1)).toEqual(before);
  });
  it("omits table dividers from a result and preserves command punctuation", () => {
    const rows = [
      {
        key: "table",
        findText: ["| Item | Due |\n| --- | --- |\n| Visa | Friday |", "git show | less"],
      },
    ];
    const [item] = findThreadMatches(rows, "Item").matches;
    expect(item?.after).toContain("Visa | Friday");
    expect(item?.after).not.toContain("---");
    expect(findThreadMatches(rows, "show | less").matches[0]?.match).toBe("show | less");
  });
  it("bounds how many excerpts a very long row can allocate", () => {
    const { matches, more } = findThreadMatches(
      [{ key: "code:2", findText: [".".repeat(5000)] }],
      ".",
    );
    expect(matches).toHaveLength(500);
    expect(more).toBe(true);
  });
});
