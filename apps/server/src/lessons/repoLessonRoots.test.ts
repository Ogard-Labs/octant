import { describe, expect, it } from "vitest";
import { readingMessage } from "./repoLessonRoots";

describe("what a lesson's file says about who reads it", () => {
  it("says Octant Harness reads the folder's file, whichever endpoint the thread runs on", () => {
    expect(readingMessage("ollama", "AGENTS.md")).toBe(
      "Octant Harness reads AGENTS.md in this folder.",
    );
    expect(readingMessage("anthropic-compatible", "CLAUDE.md")).toBe(
      "Octant Harness reads CLAUDE.md in this folder.",
    );
  });

  it("leaves it open for a runtime whose reading depends on its own setup", () => {
    expect(readingMessage("opencode", "AGENTS.md")).toMatch(/^Whether this provider reads/);
    expect(readingMessage(undefined, "AGENTS.md")).toMatch(/^Whether this provider reads/);
  });
});
