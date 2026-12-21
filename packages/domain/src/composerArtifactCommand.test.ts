import { describe, expect, it } from "vitest";
import {
  composerArtifactCommandOpens,
  composerArtifactRequest,
  readComposerArtifactCommand,
} from "./composerArtifactCommand";

describe("Octant's composer commands for artifacts", () => {
  it("reads a leading command and the words after it", () => {
    expect(readComposerArtifactCommand("/deck")).toEqual({ name: "deck", words: "" });
    expect(readComposerArtifactCommand("  /doc  ")).toEqual({ name: "doc", words: "" });
    expect(readComposerArtifactCommand("/deck launch review for the board")).toEqual({
      name: "deck",
      words: "launch review for the board",
    });
    expect(readComposerArtifactCommand("/sheet\nmonthly costs\nby team")).toEqual({
      name: "sheet",
      words: "monthly costs\nby team",
    });
  });

  it("reads nothing else as one", () => {
    for (const draft of [
      "",
      "deck",
      "/decks",
      "/Deck",
      "/review the deck",
      "make a /deck",
      "/design-system",
      "//deck",
    ]) {
      expect(readComposerArtifactCommand(draft)).toBeUndefined();
    }
  });

  it("turns a command into a plain request that never names the command", () => {
    const request = composerArtifactRequest({
      name: "deck",
      words: "launch review for the board",
    });
    expect(request).toBe("Make a slide deck in a new Canvas: launch review for the board");
    expect(composerArtifactRequest({ name: "sheet", words: "" })).toBe(
      "Make a sheet in a new Canvas.",
    );
    for (const name of ["doc", "sheet", "deck", "design"] as const) {
      expect(composerArtifactRequest({ name, words: "x" })).not.toMatch(/^\s*\//u);
    }
  });

  it("opens the kinds each command names", () => {
    expect(composerArtifactCommandOpens("doc", "document")).toBe(true);
    expect(composerArtifactCommandOpens("sheet", "spreadsheet")).toBe(true);
    expect(composerArtifactCommandOpens("deck", "deck")).toBe(true);
    expect(composerArtifactCommandOpens("design", "design")).toBe(true);
    expect(composerArtifactCommandOpens("design", "prototype")).toBe(true);
    expect(composerArtifactCommandOpens("doc", "mixed")).toBe(false);
    expect(composerArtifactCommandOpens("design", "video")).toBe(false);
  });
});
