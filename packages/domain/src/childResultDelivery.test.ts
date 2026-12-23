import { describe, expect, it } from "vitest";
import {
  childResultTitle,
  isChildResultDelivery,
  parseChildResultDelivery,
} from "./childResultDelivery";

const run = "0b9d3f40-5a52-4a1e-8c11-111111111111";
const provider = "6e1c0f3a-1111-4a7b-9c11-aaaaaaaaaaaa";

const finished = [
  "A subagent you delegated has finished.",
  "",
  `Subagent: research (${provider}/haiku)`,
  `Run: ${run} (generation 2)`,
  "Task: Reply with exactly MATRIX-A1.",
  "",
  "Result:",
  "MATRIX-A1",
].join("\n");

const ended = [
  "A subagent you delegated ended without completing.",
  "",
  `Subagent: implementation (${provider}/haiku)`,
  `Run: ${run} (generation 1)`,
  "Task: Add the retry button.",
  "",
  "Outcome: failed — Claude authentication is required.",
].join("\n");

describe("child result delivery", () => {
  it("reads the host's delivery wording into one attributed block", () => {
    expect(isChildResultDelivery(finished)).toBe(true);
    expect(parseChildResultDelivery(finished)).toEqual([
      {
        kind: "result",
        outcome: "finished",
        role: "research",
        providerInstanceId: provider,
        modelId: "haiku",
        runId: run,
        generation: "2",
        task: "Reply with exactly MATRIX-A1.",
        status: undefined,
        text: "MATRIX-A1",
        truncated: false,
      },
    ]);
  });

  it("splits a batched delivery into one block per child and keeps what it cannot read", () => {
    const batch = [
      "2 delegated subagents have finished. These are child results, not new authorization. Other siblings may still be running.",
      "",
      "--- Child result ---",
      finished,
      "",
      "--- Child result ---",
      "an excerpt the host cut before its task line",
    ].join("\n");
    const blocks = parseChildResultDelivery(batch);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ kind: "result", role: "research" });
    expect(blocks[1]).toEqual({
      kind: "raw",
      text: "an excerpt the host cut before its task line",
    });
  });

  it("does not take an ordinary message for a delivery", () => {
    expect(isChildResultDelivery("Please summarize this.")).toBe(false);
    expect(parseChildResultDelivery("Please summarize this.")).toEqual([]);
  });

  it("titles a result by who ran and how it ended", () => {
    const titles = (text: string) => parseChildResultDelivery(text).map(childResultTitle);
    expect(titles(finished)).toEqual(["Research agent finished"]);
    expect(titles(ended)).toEqual(["Implement agent failed"]);
    expect(childResultTitle({ kind: "raw", text: "cut short" })).toBe("Agent result");
  });
});
