import { describe, expect, it } from "vitest";
import { approvalAsk, askLine } from "./approvalAsk";

const ofRuntime = { reason: true } as const;

describe("approvalAsk", () => {
  it.each([
    ["Bash · npm test", "Run this command?"],
    ["Bash outside the sandbox · npm test", "Run this command outside the sandbox?"],
    ["This runs on build-box. Bash · npm test", "This runs on build-box. Run this command?"],
    ["File change · src/a.ts", "Change this file?"],
    ["Edit · src/a.ts, src/b.ts", "Change these files?"],
    ["Edit · src/a.ts and 3 more", "Change these files?"],
    ["Delete · src/a.ts", "Delete this file?"],
    ["Move · src/a.ts", "Move this file?"],
    ["Read · ~/notes/plan.md", "Read this file?"],
    ["WebFetch · https://example.com", "Use the web?"],
    ["Grep · src", "Search the files?"],
    ["mcp__tracker__create_issue · /items/7", "Use create issue (tracker)?"],
    ["Clear the old build folder · rm -rf dist", "Clear the old build folder"],
  ])("asks about %s in words, since the well holds the call", (text, question) => {
    const asked = approvalAsk(text, ofRuntime);
    expect(asked.question).toBe(question);
    expect(asked.command).toBe(text.slice(text.indexOf(" · ") + 3));
    expect(asked.summary).toBe(text);
  });

  it("keeps a line of a long command for a list and the whole of it for the well", () => {
    const command = `cd app && ${"bun test && ".repeat(20)}bun run build`;
    const asked = approvalAsk(`Bash · ${command}`, ofRuntime, "cd app && bun test…");
    expect(asked.command).toBe(command);
    expect(asked.summary.startsWith("Bash · cd app && bun test")).toBe(true);
    expect(asked.summary.endsWith("…")).toBe(true);
    expect(Array.from(asked.summary).length).toBe("Bash · ".length + 120);
  });

  it("keeps a command's line breaks in the well and folds them in the head", () => {
    expect(approvalAsk("Bash · git status\n  && git diff", ofRuntime)).toEqual({
      summary: "Bash · git status && git diff",
      question: "Run this command?",
      command: "git status\n  && git diff",
    });
  });

  it("heads an ask of several lines with its question and keeps the lines whole in the well", () => {
    const under =
      'New webhook endpoint (github)\nOnly when: body.action is "opened"\nPrompt:\nReview it.';
    expect(approvalAsk(`Create webhook automation "Review"?\n${under}`, undefined)).toEqual({
      summary: 'Create webhook automation "Review"?',
      question: 'Create webhook automation "Review"?',
      command: under,
    });
    // Lines under anything but a question are part of the sentence.
    const sentence = "Bash: git status\n  && git diff";
    expect(approvalAsk(sentence, undefined)).toEqual({ summary: sentence });
  });

  it("shows the call the host named over the step's own shortened line", () => {
    expect(approvalAsk("Write · ~/notes/gen.py", ofRuntime, "…/gen.py")).toEqual({
      summary: "Write · ~/notes/gen.py",
      question: "Change this file?",
      command: "~/notes/gen.py",
    });
  });

  it("falls back to the step's line where the host's sentence names no call", () => {
    expect(
      approvalAsk("file change: Approval is required for this action.", ofRuntime, "src/a.ts"),
    ).toEqual({
      summary: "file change: Approval is required for this action.",
      command: "src/a.ts",
    });
  });

  it("keeps Octant's own ask a sentence, whatever stands in it", () => {
    const text = `Open the page · ${"and read it ".repeat(20)}`;
    expect(approvalAsk(text, undefined)).toEqual({ summary: text });
    expect(approvalAsk(text, undefined, "row")).toEqual({ summary: text, command: "row" });
  });

  it("gives a list or a notification one short line, never the whole call", () => {
    const text = `Bash · cd app\n${"bun test && ".repeat(20)}`;
    const line = askLine({ kind: "approval", text, answers: ofRuntime });
    expect(line).not.toContain("\n");
    expect(Array.from(line).length).toBeLessThanOrEqual("Bash · ".length + 120);
    expect(askLine({ kind: "question", text: "Which · one?" })).toBe("Which · one?");
  });
});
