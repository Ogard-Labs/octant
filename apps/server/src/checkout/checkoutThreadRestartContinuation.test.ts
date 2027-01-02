import {
  decodeCodeRuntimeWork,
  decodeThreadWithCheckout,
  decodeThreadId,
  type ThreadId,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  continueCheckoutTurnsCutOffByRestart,
  type CheckoutThreadRestartContinuationPorts,
} from "./checkoutThreadRestartContinuation";
import type { CodeOperationOwnership } from "./codeOperationObservation";

const now = "2026-12-16T10:00:00.000Z";
const threadId = decodeThreadId("91000000-0000-4000-8000-000000000002");
const owned = "91000000-0000-4000-8000-000000000011";
const ordinary = "91000000-0000-4000-8000-000000000012";

function thread(): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id: threadId,
    projectId: "91000000-0000-4000-8000-000000000006",
    bindingRevisionId: "91000000-0000-4000-8000-000000000007",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "91000000-0000-4000-8000-000000000003",
    title: "Restart",
    lifecycle: "active",
    providerInstanceId: "91000000-0000-4000-8000-000000000008",
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/restart",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function providerTurn(id: string, firstSequence: number) {
  return {
    work: decodeCodeRuntimeWork({
      id,
      threadId,
      kind: "provider-turn",
      state: "waiting",
      updatedAt: now,
    }),
    firstSequence,
  };
}

/**
 * Ports that record every call by name, in order, over a thread whose newest
 * provider turn is `latest`.
 */
function recordingPorts(input: {
  readonly cutOff: ReadonlyArray<string>;
  readonly latest: string;
  readonly ownership: (operationId: string) => CodeOperationOwnership;
}) {
  const calls: Array<string> = [];
  const ports: CheckoutThreadRestartContinuationPorts = {
    cutOff: input.cutOff.map((operationId) => ({ threadId, operationId })),
    quitByPerson: false,
    readThread: () => thread(),
    runtimeWorks: () => {
      calls.push("runtimeWorks");
      const older = input.latest === owned ? ordinary : owned;
      return [providerTurn(older, 1), providerTurn(input.latest, 2)];
    },
    enabled: () => {
      calls.push("enabled");
      return true;
    },
    uncertainToolCall: () => {
      calls.push("uncertainToolCall");
      return undefined;
    },
    attempts: {
      read: () => {
        calls.push("attempts.read");
        return undefined;
      },
      record: () => {
        calls.push("attempts.record");
      },
    },
    resumability: () => {
      calls.push("resumability");
      return { kind: "resumable" };
    },
    recoverCheckouts: async () => {
      calls.push("recoverCheckouts");
    },
    liftHarnessRecovery: async () => {
      calls.push("liftHarnessRecovery");
      return { kind: "none" };
    },
    settleCutOffTurns: (id: ThreadId) => {
      calls.push(`settleCutOffTurns:${String(id)}`);
    },
    ownership: ({ operationId }) => {
      calls.push(`ownership:${operationId}`);
      return input.ownership(operationId);
    },
    settleCutOffOperation: async (id, operationId) => {
      calls.push(`settleCutOffOperation:${String(id)}:${operationId}`);
      return { status: "settled" };
    },
    dispatch: async () => {
      calls.push("dispatch");
      return { kind: "dispatched" };
    },
    releaseQueue: async () => {
      calls.push("releaseQueue");
    },
    clock: () => now,
  };
  return { ports, calls };
}

const continuationCalls = [
  "dispatch",
  "attempts.record",
  "liftHarnessRecovery",
  "recoverCheckouts",
  "releaseQueue",
] as const;

describe("Code restart continuation and a workflow's turn", () => {
  it("Code's restart continuation records only a workflow turn's cut-off and leaves the thread's other turns alone", async () => {
    const { ports, calls } = recordingPorts({
      cutOff: [owned],
      latest: owned,
      ownership: (operationId) => (operationId === owned ? "owned" : "not-owned"),
    });

    const report = await continueCheckoutTurnsCutOffByRestart(ports);

    expect(calls).toEqual([
      `ownership:${owned}`,
      `settleCutOffOperation:${String(threadId)}:${owned}`,
      `settleCutOffTurns:${String(threadId)}`,
    ]);
    for (const call of continuationCalls) expect(calls).not.toContain(call);
    expect(report).toBeUndefined();
  });

  it("an ownership read that fails leaves the turn alone", async () => {
    const { ports, calls } = recordingPorts({
      cutOff: [owned],
      latest: owned,
      ownership: () => {
        throw new Error("projection unavailable");
      },
    });

    const report = await continueCheckoutTurnsCutOffByRestart(ports);

    expect(calls.some((call) => call.startsWith("settleCutOffOperation"))).toBe(false);
    for (const call of continuationCalls) expect(calls).not.toContain(call);
    expect(calls).toContain(`settleCutOffTurns:${String(threadId)}`);
    expect(report).toBeUndefined();
  });

  it("a released workflow turn is settled but never continued", async () => {
    const { ports, calls } = recordingPorts({
      cutOff: [owned],
      latest: owned,
      ownership: (operationId) => (operationId === owned ? "released" : "not-owned"),
    });

    const report = await continueCheckoutTurnsCutOffByRestart(ports);

    expect(calls).toEqual([`ownership:${owned}`, `settleCutOffTurns:${String(threadId)}`]);
    expect(report).toBeUndefined();
  });

  it("tells the start which turn the restart cut off, so the continuation keeps its origin", async () => {
    const { ports } = recordingPorts({
      cutOff: [ordinary],
      latest: ordinary,
      ownership: () => "not-owned",
    });
    const continued: string[] = [];
    await continueCheckoutTurnsCutOffByRestart({
      ...ports,
      dispatch: async (_thread, continuation, _prompt, cutOffOperationId) => {
        continued.push(cutOffOperationId);
        expect(String(continuation)).not.toBe(cutOffOperationId);
        return { kind: "dispatched" };
      },
    });
    expect(continued).toEqual([ordinary]);
  });

  it("an unowned cut-off turn is continued exactly as before", async () => {
    const { ports, calls } = recordingPorts({
      cutOff: [ordinary],
      latest: ordinary,
      ownership: () => "not-owned",
    });

    const report = await continueCheckoutTurnsCutOffByRestart(ports);

    expect(calls).toEqual([
      `ownership:${ordinary}`,
      "runtimeWorks",
      "enabled",
      "uncertainToolCall",
      "attempts.read",
      "resumability",
      "recoverCheckouts",
      "liftHarnessRecovery",
      "attempts.read",
      "attempts.record",
      `settleCutOffTurns:${String(threadId)}`,
      "dispatch",
      "releaseQueue",
    ]);
    expect(report).toEqual({
      at: now,
      continued: [{ mode: "code", threadId: String(threadId) }],
      held: [],
    });
  });

  it("an unowned turn on a thread a workflow also cut off is continued after the workflow's turn is settled alone", async () => {
    const { ports, calls } = recordingPorts({
      cutOff: [owned, ordinary],
      latest: ordinary,
      ownership: (operationId) => (operationId === owned ? "owned" : "not-owned"),
    });

    const report = await continueCheckoutTurnsCutOffByRestart(ports);

    expect(calls.slice(0, 3)).toEqual([
      `ownership:${owned}`,
      `settleCutOffOperation:${String(threadId)}:${owned}`,
      `settleCutOffTurns:${String(threadId)}`,
    ]);
    expect(calls).toContain("dispatch");
    expect(report?.continued).toEqual([{ mode: "code", threadId: String(threadId) }]);
  });
});
