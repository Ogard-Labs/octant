import { describe, expect, it } from "vitest";
import { publicLinkMenuLabel } from "./smoke-packaged-canvas-native";

describe("packaged Canvas export destination", () => {
  it.each(["Public link — Ready", "Public link - Ready", "Pubic link - Ready"])(
    "keeps the observed label %s for the exact native click",
    (text) => {
      expect(
        publicLinkMenuLabel([
          { text: "sharehtml.org - Ready" },
          { text: "GitHub Gist — Not connected" },
          { text },
          { text: "Review export" },
        ]),
      ).toBe(text);
    },
  );

  it("rejects a status list, disconnected destinations and partial matches", () => {
    expect(
      publicLinkMenuLabel([
        { text: "Public link" },
        { text: "Ready" },
        { text: "Public link — Not connected" },
        { text: "Other Public link - Ready" },
      ]),
    ).toBeUndefined();
  });

  it("rejects ambiguous rows even when Vision reads them differently", () => {
    expect(
      publicLinkMenuLabel([{ text: "Public link — Ready" }, { text: "Pubic link - Ready" }]),
    ).toBeUndefined();
  });
});
