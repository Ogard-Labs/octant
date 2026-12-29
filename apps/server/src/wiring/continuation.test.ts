import { EventEnvelope } from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
} from "@octant/contracts/scripted-workflows";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { ScriptedWorkflowProjection } from "../scriptedWorkflows/scriptedWorkflowProjection";
import { scriptedWorkflowStopOwnership, settleStrandedCheckoutTurns } from "./continuation";

const uuid = (n: number) => `92000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DIGEST = `sha256:${"a".repeat(64)}`;
const AT = "2026-12-16T10:00:00.000Z";
const runId = uuid(1);
const threadId = uuid(2);
const claimedOperation = uuid(3);
const decodeEnvelope = Schema.decodeUnknownSync(EventEnvelope);

function envelope(version: number, eventName: string, payload: unknown) {
  return decodeEnvelope({
    eventId: uuid(100 + version),
    globalSequence: version,
    aggregateType: SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
    aggregateId: runId,
    aggregateVersion: version,
    eventName,
    eventVersion: 1,
    hostId: uuid(90),
    correlationId: uuid(91),
    actor: { kind: "system", actorId: uuid(92) },
    occurredAt: AT,
    payload,
  });
}

/** A projection holding one run that claimed one checkout turn. */
function projectionWithClaimedCheckoutTurn(): ScriptedWorkflowProjection {
  const projection = new ScriptedWorkflowProjection();
  projection.reloadAggregate(SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE, runId, [
    envelope(1, SCRIPTED_WORKFLOW_EVENT_NAMES.runStarted, {
      runId,
      projectId: uuid(4),
      definitionId: uuid(5),
      revisionId: uuid(6),
      authorizationEpoch: 1,
      approvalDigest: DIGEST,
      workflow: "nightly-review",
      runLevel: "full-access",
      rootRunId: runId,
      ancestors: [],
      origin: "person",
      input: {},
      requestDigest: DIGEST,
    }),
    envelope(2, SCRIPTED_WORKFLOW_EVENT_NAMES.launchClaimed, {
      runId,
      seq: 1,
      attempt: 1,
      slot: "first",
      claim: 1,
      identity: { mode: "code", operationId: claimedOperation, sessionId: uuid(7) },
    }),
  ]);
  return projection;
}

describe("turns an earlier host left waiting on a runtime that is gone", () => {
  it("settles each one nobody can answer, and leaves a refused resume, a workflow's turn and this start's own", async () => {
    const stranded = uuid(20);
    const refused = uuid(21);
    const cutOff = uuid(22);
    const settled: string[] = [];
    await settleStrandedCheckoutTurns({
      codeOperationRuntime: {
        settleCutOffOperation: async (_threadId: string, operationId: string) => {
          settled.push(operationId);
          return { status: "settled" };
        },
      },
      persistence: {
        checkoutTurnsCutOffByRestart: [{ threadId, operationId: cutOff }],
        readWaitingCheckoutTurns: () =>
          [stranded, refused, claimedOperation, cutOff].map((operationId) => ({
            threadId,
            operationId,
          })),
        readThreadWithCheckout: () => ({}),
        scriptedWorkflowProjection: projectionWithClaimedCheckoutTurn(),
        journal: {
          replayAggregate: ({ aggregateId }: { readonly aggregateId: string }) => [
            {
              payload: {
                threadId,
                operationId: aggregateId,
                cursor: 1,
                occurredAt: AT,
                event: {
                  kind: "operation-state",
                  state: "waiting",
                  failure: {
                    category: aggregateId === refused ? "stale" : "failed",
                    message: "The runtime ended.",
                  },
                },
              },
            },
          ],
        },
      },
    } as never);
    expect(settled).toEqual([stranded]);
  });
});

describe("usage-limit continuation of a workflow's checkout turn", () => {
  it("the person's reset defaults and resume at reset leave a workflow-owned checkout turn alone", () => {
    const projection = projectionWithClaimedCheckoutTurn();
    expect(projection.run(runId)).toBeDefined();

    expect(
      scriptedWorkflowStopOwnership(projection, {
        mode: "code",
        threadId,
        turnId: claimedOperation,
      }),
    ).toBe("owned");
    expect(
      scriptedWorkflowStopOwnership(projection, { mode: "code", threadId, turnId: uuid(8) }),
    ).toBe("not-owned");
    // A Code operation id is never read as a folder turn's id.
    expect(
      scriptedWorkflowStopOwnership(projection, {
        mode: "work",
        threadId,
        turnId: claimedOperation,
      }),
    ).toBe("not-owned");
  });
});
