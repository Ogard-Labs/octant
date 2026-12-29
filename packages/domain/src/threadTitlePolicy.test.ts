import { describe, expect, it } from "vitest";
import { promptTitle } from "./threadTitlePolicy";

describe("promptTitle", () => {
  it("keeps a sentence whole and puts it on one line", () => {
    const message =
      "Add rate limiting to the API:\n60 requests a minute for each key, and say so in a header.";
    expect(promptTitle(message)).toBe(
      "Add rate limiting to the API: 60 requests a minute for each key, and say so in a header.",
    );
  });

  it("ends a long message at a word", () => {
    const title = promptTitle("rename every note ".repeat(20));
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title).toMatch(/(?:rename|every|note)…$/);
  });

  it("cuts one unbroken run rather than losing it", () => {
    expect(promptTitle("a".repeat(400))).toBe(`${"a".repeat(119)}…`);
  });
});
