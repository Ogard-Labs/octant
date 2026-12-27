import { describe, expect, it } from "vitest";
import { approvalAsk, askLine } from "./approvalAsk";

const ofRuntime = { reason: true } as const;

describe("approvalAsk", () => {
  it("heads the card with a short line of a long command and keeps the whole of it for the well", () => {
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
      command: "git status\n  && git diff",
    });
  });

  it("shows the call the host named over the step's own shortened line", () => {
    expect(approvalAsk("Write · ~/notes/gen.py", ofRuntime, "…/gen.py")).toEqual({
      summary: "Write · ~/notes/gen.py",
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

  it("leaves a short ask without a step as it is", () => {
    expect(approvalAsk("Edit · report.md", ofRuntime)).toEqual({ summary: "Edit · report.md" });
  });
});
