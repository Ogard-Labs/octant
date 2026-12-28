import type { FolderTurnState, FolderTurnStreamFrame } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { applyFolderTurnStreamFrame } from "./folderTurnStreamFrames";

const threadId = "00000000-0000-4000-8000-000000000201";

const turn = (requestId: string, fields: Record<string, unknown> = {}) =>
  ({
    requestId,
    turnId: `turn-${requestId}`,
    threadId,
    status: "accepted",
    prompt: `ask ${requestId}`,
    transcript: [{ role: "user", text: `ask ${requestId}`, status: "completed" }],
    updatedAt: "2026-12-01T08:00:00.000Z",
    ...fields,
  }) as unknown as FolderTurnState;
const frame = (fields: Record<string, unknown>) =>
  ({ sequence: 1, threadId, ...fields }) as unknown as FolderTurnStreamFrame;
const delta = (requestId: string, text: string) =>
  frame({ kind: "response-delta", requestId, text });

describe("applyFolderTurnStreamFrame", () => {
  it("grows the reply of the turn a delta is for and leaves the others as they are", () => {
    const earlier = turn("a", { status: "completed", response: "Done." });
    const held = [earlier, turn("b")];

    const first = applyFolderTurnStreamFrame(held, delta("b", "Hel"));
    const second = applyFolderTurnStreamFrame(first, delta("b", "lo"));

    expect(second[0]).toBe(earlier);
    expect(second[1]).toMatchObject({
      status: "running",
      response: "Hello",
      transcript: [
        { role: "user", text: "ask b" },
        { role: "assistant", text: "Hello", status: "running" },
      ],
    });
    expect(held[1]?.response).toBeUndefined();
  });

  it("gives the held turns back for a frame that changes none of them", () => {
    const held = [turn("a")];
    for (const unrelated of [
      delta("unknown", "text"),
      frame({ kind: "turn-tasks", requestId: "unknown", tasks: [] }),
      frame({ kind: "snapshot-required" }),
      frame({ kind: "compaction-settled", compaction: {} }),
      frame({ kind: "provider-retry", requestId: "a", attempt: 1 }),
      frame({ kind: "provider-retry-cleared", requestId: "a" }),
    ]) {
      expect(applyFolderTurnStreamFrame(held, unrelated)).toBe(held);
    }
  });

  it("puts a tool step in the turn's list by its call, and replaces it when it changes", () => {
    const step = (toolCallId: string, state: string) => ({ toolCallId, name: "Read", state });
    const withStep = (toolStep: unknown, more: Record<string, unknown> = {}) =>
      frame({
        kind: "turn-tool-step",
        requestId: "a",
        toolStep,
        toolStepsTruncated: false,
        ...more,
      });

    let turns: ReadonlyArray<FolderTurnState> = [turn("a")];
    turns = applyFolderTurnStreamFrame(turns, withStep(step("one", "running")));
    turns = applyFolderTurnStreamFrame(turns, withStep(step("two", "running")));
    turns = applyFolderTurnStreamFrame(
      turns,
      withStep(step("one", "completed"), { reasoningMs: 40 }),
    );

    expect(turns[0]?.toolSteps).toEqual([step("one", "completed"), step("two", "running")]);
    expect(turns[0]?.reasoningMs).toBe(40);
  });

  it("puts tasks and notices on the turn they are about", () => {
    const tasks = [{ taskId: "one", state: "running", summary: "Watch" }];
    const loop = { kind: "turn-loop-noticed", toolName: "Read", count: 6 };
    const stall = { kind: "turn-stall-noticed", idleMs: 1_000 };
    let turns: ReadonlyArray<FolderTurnState> = [turn("a")];
    turns = applyFolderTurnStreamFrame(turns, frame({ kind: "turn-tasks", requestId: "a", tasks }));
    turns = applyFolderTurnStreamFrame(
      turns,
      frame({ kind: "turn-loop-noticed", requestId: "a", notice: loop }),
    );
    turns = applyFolderTurnStreamFrame(
      turns,
      frame({ kind: "turn-stall-noticed", requestId: "a", notice: stall }),
    );
    expect(turns[0]).toMatchObject({ tasks, loopNotice: loop, stallNotice: stall });
  });

  it("puts a settled turn in the place of the running one, or last when it was not held", () => {
    const settled = turn("b", { status: "completed", response: "Whole." });
    const settle = frame({ kind: "turn-settled", turn: settled });

    expect(applyFolderTurnStreamFrame([turn("b"), turn("c")], settle).at(0)).toBe(settled);
    expect(applyFolderTurnStreamFrame([turn("a")], settle).at(-1)).toBe(settled);
  });
});
