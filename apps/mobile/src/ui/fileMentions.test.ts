import { describe, expect, it } from "vitest";
import { activeFileMentionQuery, applyFileMention } from "./fileMentions";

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
});
