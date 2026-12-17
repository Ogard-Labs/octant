import { SCRIPTED_WORKFLOW_PAUSE_REASONS } from "@octant/contracts/scripted-workflows";
import { decodeScriptedWorkflowRouteAnswer } from "@octant/contracts/scripted-workflow-routes";
import { describe, expect, it } from "vitest";
import {
  WORKFLOW_FIXTURE_NOW,
  workflowDefinitionFixture,
  workflowDefinitionsPageFixture,
  workflowPausedRunFixture,
  workflowQuestionFixture,
  workflowRevisionFixture,
  workflowRunFixture,
  workflowRunSummaryFixture,
} from "./workflowTestFixtures";

describe("workflow test fixtures", () => {
  it("every fixture answer decodes under the host's route contract, and paused fixtures admit what the host would", () => {
    for (const state of [
      "running",
      "waiting-turn",
      "needs-you",
      "suspended",
      "revoked",
      "signal-open",
      "signal-expired",
      "ended",
    ] as const) {
      expect(decodeScriptedWorkflowRouteAnswer.run(workflowRunFixture(state)), state).toBeDefined();
    }
    for (const reason of SCRIPTED_WORKFLOW_PAUSE_REASONS) {
      expect(
        decodeScriptedWorkflowRouteAnswer.run(workflowPausedRunFixture(reason)),
        reason,
      ).toBeDefined();
    }
    expect(
      decodeScriptedWorkflowRouteAnswer.runs({
        status: "page",
        items: [workflowRunSummaryFixture()],
      }),
    ).toBeDefined();
    expect(
      decodeScriptedWorkflowRouteAnswer.definitions(workflowDefinitionsPageFixture()),
    ).toBeDefined();
    for (const state of [
      "needs-review",
      "changed-since-review",
      "not-described",
      "enabled",
    ] as const) {
      expect(
        decodeScriptedWorkflowRouteAnswer.definition(workflowDefinitionFixture(state)),
        state,
      ).toBeDefined();
    }
    expect(decodeScriptedWorkflowRouteAnswer.revision(workflowRevisionFixture())).toBeDefined();
    expect(workflowQuestionFixture().kind).toBe("workflow-question");

    const admits = (run: ReturnType<typeof workflowPausedRunFixture>) => run.run.admits;
    expect(admits(workflowPausedRunFixture("usage-limited"))).toEqual([
      "continue",
      "retry",
      "cancel",
    ]);
    expect(admits(workflowPausedRunFixture("usage-limited", { validReset: true }))).toContain(
      "continue-at-reset",
    );
    expect(admits(workflowPausedRunFixture("limit", { limitAtMaximum: true }))).toEqual(["cancel"]);
    expect(workflowRunFixture("revoked").run.admits).toEqual(["reauthorize", "cancel"]);
  });

  it("keeps a suspended run's pause and a waiting turn's thread, and dates the signal waits around now", () => {
    expect(workflowRunFixture("suspended").run).toMatchObject({
      overlay: "suspended",
      pause: { reason: "cut-off" },
    });
    const waitingTurn = workflowRunFixture("waiting-turn");
    expect(waitingTurn.run.waiting).toMatchObject({ on: "turn", threadId: "thread-fixture-1" });
    expect(waitingTurn.steps.items[0]?.agent?.thread).toEqual({
      mode: "work",
      threadId: "thread-fixture-1",
    });
    const now = Date.parse(WORKFLOW_FIXTURE_NOW);
    expect(Date.parse(workflowRunFixture("signal-open").waits[0]?.deadline ?? "")).toBeGreaterThan(
      now,
    );
    expect(Date.parse(workflowRunFixture("signal-expired").waits[0]?.deadline ?? "")).toBeLessThan(
      now,
    );
  });
});
