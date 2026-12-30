import type { AutomationThreadRun } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { endsAutomationRunTurn } from "./automationRunTurnEnd";

const threadId = "a0000000-0000-4000-8000-000000000001";
const ended = (status: string, eventName = "thread.folder.turn-updated@1") => ({
  aggregateId: threadId,
  eventName,
  payload: {
    kind: "turn-updated",
    threadId,
    turnId: "f0000000-0000-4000-8000-000000000001",
    status,
  },
});
const holding = (lifecycle: AutomationThreadRun["lifecycle"]) => ({
  runForThread: vi.fn((id: string, matches?: (run: AutomationThreadRun) => boolean) =>
    [{ threadId: id, lifecycle } as AutomationThreadRun].find((run) => matches?.(run) !== false),
  ),
});

describe("a run whose turn ended", () => {
  it.each(["completed", "failed"])("is looked at at once when its turn is %s", (status) => {
    expect(endsAutomationRunTurn([ended(status) as never], holding("running"))).toBe(true);
  });

  it("is left alone once it is over, and while its turn still runs", () => {
    expect(endsAutomationRunTurn([ended("completed") as never], holding("completed"))).toBe(false);
    expect(endsAutomationRunTurn([ended("running") as never], holding("running"))).toBe(false);
  });

  it("reads no run for the steps a turn journals", () => {
    const projection = holding("running");
    expect(
      endsAutomationRunTurn(
        [ended("completed", "thread.checkout.operation-event-recorded@1") as never],
        projection,
      ),
    ).toBe(false);
    expect(projection.runForThread).not.toHaveBeenCalled();
  });
});
