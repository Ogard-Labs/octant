import { describe, expect, it } from "vitest";
import { blockKindsPhrase } from "./canvasBlockKindWords";

describe("what a kind of block is called in a sentence", () => {
  it("counts each kind once, in everyday words", () => {
    expect(blockKindsPhrase(["metric", "deck", "metric"])).toEqual({
      text: "the two key figures and the slides",
      several: true,
    });
    expect(blockKindsPhrase(["bar-list"])).toEqual({ text: "the bar list", several: false });
    expect(blockKindsPhrase(["deck"])).toEqual({ text: "the slides", several: true });
    expect(blockKindsPhrase(Array.from({ length: 12 }, () => "chart" as const)).text).toBe(
      "the 12 charts",
    );
  });
});
