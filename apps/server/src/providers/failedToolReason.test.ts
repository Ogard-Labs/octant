import { describe, expect, it } from "vitest";

import { claudeToolFailure, octantToolReason, TOOL_FAILED } from "./failedToolReason";

const failure = (toolName: string, text?: string, fileTool = false) =>
  claudeToolFailure({ toolName, text, fileTool });

describe("why a tool failed", () => {
  it.each([
    {
      says: "Octant's own answer",
      message: failure(
        "mcp__octant__octant_html",
        JSON.stringify({ error: "invalid-path", message: "path must point to an .html file." }),
      ),
      expected: "path must point to an .html file.",
    },
    {
      says: "an answer that holds only its sentence",
      message: failure(
        "mcp__octant__octant_canvas",
        JSON.stringify({ error: "That artifact is unavailable." }),
      ),
      expected: "That artifact is unavailable.",
    },
    {
      says: "a command's exit code, never what it printed",
      message: failure("Bash", "Exit code 2\nsecret output"),
      expected: "The command exited with code 2.",
    },
    {
      says: "the runtime's refusal, without the folder it names",
      message: failure(
        "Read",
        "<tool_use_error>File does not exist: /Users/ada/checkout/a.ts\nmore</tool_use_error>",
      ),
      expected: "File does not exist: …/a.ts",
    },
    {
      says: "a file tool's own sentence, never the text it was looking for",
      message: failure("Edit", "String to replace not found in file.\nString: private", true),
      expected: "String to replace not found in file.",
    },
  ])("names $says", ({ message, expected }) => {
    expect(message).toBe(expected);
  });

  it.each([
    { from: "no result", message: failure("Bash") },
    { from: "a command's output", message: failure("Bash", "fatal: private detail") },
    {
      from: "a connector's answer",
      message: failure("mcp__tracker__search", JSON.stringify({ message: "private remote text" })),
    },
    {
      from: "a code meant for the model",
      message: failure("mcp__octant__octant_github", JSON.stringify({ error: "tool-unavailable" })),
    },
  ])("says only that it failed for $from", ({ message }) => {
    expect(message).toBe(TOOL_FAILED);
  });

  it("redacts a secret and keeps a long answer to one line", () => {
    const reason = octantToolReason(
      "octant_terminal",
      JSON.stringify({ message: `API_TOKEN=hunter2 was refused.\n${"x ".repeat(400)}` }),
    );
    expect(reason).toBe("API_TOKEN=[redacted] was refused.");
  });
});
