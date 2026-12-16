import { describe, expect, it } from "vitest";
import { stackPlaceSentence } from "./stackPlace";

describe("stackPlaceSentence", () => {
  it("names the layer below a GitHub pull request as #11", () => {
    expect(stackPlaceSentence({ position: 2, size: 3, parent: 11 })).toBe(
      "Layer 2 of 3 of a stack, on #11",
    );
  });

  it("names the layer below a GitLab merge request as !11, since #11 is an issue there", () => {
    expect(stackPlaceSentence({ position: 2, size: 3, parent: 11 }, "gitlab")).toBe(
      "Layer 2 of 3 of a stack, on !11",
    );
  });
});
