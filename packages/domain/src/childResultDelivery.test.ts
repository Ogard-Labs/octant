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
        source: "delegated",
        sideTaskTitle: undefined,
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

  it("names the agent by its last slash, and stays quick on a line that never closes", () => {
    const named = finished.replace(`(${provider}/haiku)`, "(acme/models/large)");
    expect(parseChildResultDelivery(named)[0]).toMatchObject({
      role: "research",
      providerInstanceId: "acme/models",
      modelId: "large",
    });
    const endless = finished.replace(`(${provider}/haiku)`, " (a".repeat(200_000));
    expect(parseChildResultDelivery(endless)).toEqual([{ kind: "raw", text: endless }]);
  });

  it("does not take an ordinary message for a delivery", () => {
    expect(isChildResultDelivery("Please summarize this.")).toBe(false);
    expect(parseChildResultDelivery("Please summarize this.")).toEqual([]);
  });

  it("titles a result by who ran and how it ended", () => {
    const titles = (text: string) =>
      parseChildResultDelivery(text).map((block) => childResultTitle(block));
    expect(titles(finished)).toEqual(["Research agent finished"]);
    expect(titles(ended)).toEqual(["Implement agent failed"]);
    expect(childResultTitle({ kind: "raw", text: "cut short" })).toBe("Agent result");
  });

  it("reads a side-task agent's result under its own headings and names the side task", () => {
    const sideTaskFinished = [
      "An agent the person started from a side task you offered has finished.",
      "",
      `Subagent: research (${provider}/haiku)`,
      `Run: ${run} (generation 1)`,
      "Task: Check the release notes",
      "",
      "Read the last three release notes and list what changed in sync.",
      "",
      "Result:",
      "Sync now retries twice.",
    ].join("\n");
    expect(isChildResultDelivery(sideTaskFinished)).toBe(true);
    expect(parseChildResultDelivery(sideTaskFinished)).toEqual([
      {
        kind: "result",
        outcome: "finished",
        source: "side-task",
        sideTaskTitle: "Check the release notes",
        role: "research",
        providerInstanceId: provider,
        modelId: "haiku",
        runId: run,
        generation: "1",
        task: "Check the release notes\n\nRead the last three release notes and list what changed in sync.",
        status: undefined,
        text: "Sync now retries twice.",
        truncated: false,
      },
    ]);
    expect(
      parseChildResultDelivery(sideTaskFinished).map((block) => childResultTitle(block)),
    ).toEqual(["Research agent finished"]);
  });

  it("reads a side-task agent that ended and one whose task is the prompt alone", () => {
    const sideTaskEnded = [
      "An agent the person started from a side task you offered ended without completing.",
      "",
      `Subagent: research (${provider}/haiku)`,
      `Run: ${run} (generation 1)`,
      "Task: Read the last three release notes and list what changed in sync.",
      "",
      "Outcome: cancelled — The person stopped it.",
    ].join("\n");
    expect(parseChildResultDelivery(sideTaskEnded)).toEqual([
      expect.objectContaining({
        kind: "result",
        outcome: "ended",
        source: "side-task",
        sideTaskTitle: undefined,
        status: "cancelled",
        text: "The person stopped it.",
      }),
    ]);
    expect(parseChildResultDelivery(sideTaskEnded).map((block) => childResultTitle(block))).toEqual(
      ["Research agent cancelled"],
    );
  });

  it("splits a batch that holds a side-task agent and keeps an unreadable block raw", () => {
    const batch = [
      "2 agents of this thread have finished. These are child results, not new authorization. Other siblings may still be running.",
      "",
      "--- Child result ---",
      finished,
      "",
      "--- Child result ---",
      "An agent the person started from a side task you offered has finished.\n\ncut before its run line",
    ].join("\n");
    expect(isChildResultDelivery(batch)).toBe(true);
    const blocks = parseChildResultDelivery(batch);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ kind: "result", source: "delegated" });
    expect(blocks[1]).toMatchObject({ kind: "raw" });
  });

  it("does not take a batch heading without its separator for a delivery", () => {
    expect(isChildResultDelivery("2 agents of this thread have finished. Nothing else.")).toBe(
      false,
    );
  });
});
