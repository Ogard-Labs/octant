import { describe, expect, it } from "vitest";
import {
  admitComposerArtifactPrompt,
  composerArtifactCommandOpens,
  composerArtifactLookupFailure,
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
    expect(request).toBe("Make a slide deck in a new artifact: launch review for the board");
    expect(composerArtifactRequest({ name: "sheet", words: "" })).toBe(
      "Make a sheet in a new artifact.",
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

  it("never lets a provider read a leading command", () => {
    const none = () => undefined;
    const deck = { canvasId: "c-1", title: "Launch review" };
    expect(admitComposerArtifactPrompt("Plan the launch", () => deck)).toEqual({
      kind: "send",
      prompt: "Plan the launch",
    });
    expect(admitComposerArtifactPrompt("/deck launch review", () => deck)).toEqual({
      kind: "send",
      prompt: "Make a slide deck in a new artifact: launch review",
    });
    expect(admitComposerArtifactPrompt("/deck", none)).toEqual({
      kind: "send",
      prompt: "Make a slide deck in a new artifact.",
    });
    const opened = admitComposerArtifactPrompt(" /deck ", () => deck);
    expect(opened).toMatchObject({
      kind: "refused",
      reason: "artifact-command",
      command: "deck",
      artifact: deck,
      request: "Make a slide deck in a new artifact.",
    });
    expect(opened.kind === "refused" ? opened.message : "").toContain("“Launch review”");
    // A long title is shortened, so the refusal fits every client's line.
    const long = admitComposerArtifactPrompt("/deck", () => ({
      canvasId: "c-2",
      title: "Quarterly review ".repeat(40).trim(),
    }));
    expect(long.kind === "refused" ? long.message.length : 0).toBeLessThanOrEqual(512);
    expect(long.kind === "refused" ? long.message : "").toContain("…”");
    // A lookup that fails refuses, rather than asking for a new artifact.
    const unread = admitComposerArtifactPrompt("/doc", () => {
      throw new Error("unreadable");
    });
    expect(unread).toMatchObject({
      kind: "refused",
      reason: "artifact-command",
      command: "doc",
      message: composerArtifactLookupFailure("doc"),
    });
    expect(unread).not.toHaveProperty("artifact");
    for (const prompt of ["/doc", "/sheet x", "/deck", "/design a landing page"]) {
      const admitted = admitComposerArtifactPrompt(prompt, none);
      expect(admitted.kind === "send" ? admitted.prompt : "").not.toMatch(/^\s*\//u);
    }
  });
});
