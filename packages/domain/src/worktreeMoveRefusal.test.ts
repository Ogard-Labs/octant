import { describe, expect, it } from "vitest";
import { checkoutInUseSentence } from "./worktreeMoveRefusal";

describe("what holds back a move into a new worktree", () => {
  it("names the threads at work, and counts the rest", () => {
    expect(checkoutInUseSentence(["Fix search"])).toBe(
      "“Fix search” is working in this checkout right now.",
    );
    expect(checkoutInUseSentence(["A", "B"])).toBe(
      "“A” and “B” are working in this checkout right now.",
    );
    expect(checkoutInUseSentence(["A", "B", "C", "D"])).toBe(
      "“A”, “B” and 2 more threads are working in this checkout right now.",
    );
  });

  it("says so in general words when no name is given", () => {
    expect(checkoutInUseSentence(undefined)).toBe(
      "Another thread is working in this checkout right now.",
    );
  });
});
