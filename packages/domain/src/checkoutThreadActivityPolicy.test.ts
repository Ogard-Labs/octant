import type { CodeOperationEvent } from "@octant/contracts/code-operation-events";
import { describe, expect, it } from "vitest";
import {
  codeOperationEventIsTurnActivity,
  latestCheckoutTurnActivity,
} from "./checkoutThreadActivityPolicy";

// The rule reads only an event's kind, a result's kind and failure cause and
// an ask's resolution, so the rest of each event is left out here.
const event = (fields: Record<string, unknown>) => fields as unknown as CodeOperationEvent;
const result = (kind: string, fields: Record<string, unknown> = {}) =>
  event({ kind: "operation-result", result: { kind, ...fields } });

describe("codeOperationEventIsTurnActivity", () => {
  it("counts a turn: its start, the agent's work and asks, an answer, a Stop and its result", () => {
    for (const kind of [
      "conversation-turn-started",
      "runtime-turn-started",
      "provider-content",
      "tool-activity",
      "task-progress",
      "task-list",
      "child-activity",
      "approval-requested",
      "approval-reviewed",
      "approval-answered",
      "owner-approval-settled",
      "input-requested",
      "conversation-turn-stop-requested",
    ]) {
      expect(codeOperationEventIsTurnActivity(event({ kind })), kind).toBe(true);
    }
    expect(codeOperationEventIsTurnActivity(result("provider-turn-state"))).toBe(true);
    // A refused start is still the person's message arriving.
    expect(
      codeOperationEventIsTurnActivity(
        result("provider-turn-state", { failure: { cause: "spend-ceiling" } }),
      ),
    ).toBe(true);
    expect(
      codeOperationEventIsTurnActivity(event({ kind: "input-settled", resolution: "answered" })),
    ).toBe(true);
  });

  it("does not count what a window reads when it opens the thread", () => {
    for (const kind of [
      "git-observed",
      "git-hunks",
      "git-draft-state",
      "review-target-state",
      "review-findings-state",
      "turn-review-preview",
      "pull-request-review",
      "rewind-preview",
      "terminal-state",
      "operation-failed",
    ]) {
      expect(codeOperationEventIsTurnActivity(result(kind)), kind).toBe(false);
    }
  });

  it("does not count what the host records beside a turn or settles by itself", () => {
    for (const kind of [
      // A Git operation, a test run and a terminal command report through it,
      // and a restart writes it for the turn it cut off.
      "operation-state",
      "conversation-turn-changed-files",
      "conversation-turn-review-preview",
      "conversation-turn-file-reviewed",
      "file-change",
      "diff",
      "usage",
      "reasoning-time",
      "provider-limit",
      "provider-retry",
      "provider-session-ready",
      "native-session-adopted",
      "context-handoff-attached",
      "fork-context-merged",
      "fork-context-delivered",
      "turn-loop-noticed",
      "turn-loop-stopped",
      "turn-stall-noticed",
      "terminal-output",
      "terminal-state-changed",
    ]) {
      expect(codeOperationEventIsTurnActivity(event({ kind })), kind).toBe(false);
    }
    for (const resolution of ["unanswered", "undelivered", "interrupted"]) {
      expect(
        codeOperationEventIsTurnActivity(event({ kind: "input-settled", resolution })),
        resolution,
      ).toBe(false);
    }
    // The end the host writes, when it starts again, for a turn it never sent.
    expect(
      codeOperationEventIsTurnActivity(
        result("provider-turn-state", { failure: { cause: "restart" } }),
      ),
    ).toBe(false);
  });
});

describe("latestCheckoutTurnActivity", () => {
  const turn = event({ kind: "provider-content" });
  const look = result("git-observed");

  it("is the newest turn frame, whatever a window read after it", () => {
    expect(
      latestCheckoutTurnActivity([
        { occurredAt: "2026-12-18T09:00:00.000Z", event: turn },
        { occurredAt: "2026-12-18T09:04:00.000Z", event: turn },
        { occurredAt: "2026-12-21T08:00:00.000Z", event: look },
        { occurredAt: "2026-12-21T08:00:30.000Z", event: look },
      ]),
    ).toBe("2026-12-18T09:04:00.000Z");
  });

  it("is undefined for a thread a window only read", () => {
    expect(latestCheckoutTurnActivity([])).toBeUndefined();
    expect(
      latestCheckoutTurnActivity([{ occurredAt: "2026-12-21T08:00:00.000Z", event: look }]),
    ).toBeUndefined();
  });
});
