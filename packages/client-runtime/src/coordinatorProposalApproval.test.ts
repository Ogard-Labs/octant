import { decodeThreadWithCheckout, type CodePlannerView } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  approveCoordinatorProposalBatch,
  declineCoordinatorProposalBatch,
  type CoordinatorProposalDecisionPort,
} from "./coordinatorProposalApproval";

const NOW = "2026-12-25T10:00:00.000Z";
const PROJECT_ID = "10000000-0000-4000-8000-000000000001";
const COORDINATOR_ID = "10000000-0000-4000-8000-000000000002";
const PROVIDER_ID = "10000000-0000-4000-8000-000000000003";
const CHECKOUT_ID = "10000000-0000-4000-8000-000000000004";
const BINDING_ID = "10000000-0000-4000-8000-000000000005";

function coordinatorThread() {
  return decodeThreadWithCheckout({
    id: COORDINATOR_ID,
    projectId: PROJECT_ID,
    bindingRevisionId: BINDING_ID,
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: CHECKOUT_ID,
    title: "Coordinator",
    lifecycle: "active",
    providerInstanceId: PROVIDER_ID,
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "octant/coordinator",
      remoteName: "origin",
      proposedBaseRepository: "origin",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: NOW,
    },
    coordinator: true,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function proposalEntry(suffix: string, title: string): CodePlannerView["proposals"][number] {
  return {
    proposalVersion: 1 as never,
    proposal: {
      id: `20000000-0000-4000-8000-0000000000${suffix}` as never,
      projectId: PROJECT_ID as never,
      plannerThreadId: COORDINATOR_ID as never,
      fromCoordinator: true,
      title,
      intent: `Implement ${title}`,
      status: "pending",
      proposedAt: NOW as never,
    },
  };
}

describe("coordinator proposal batch actions", () => {
  it("declines every pending proposal sequentially and stops on the first refusal", async () => {
    const firstEntry = proposalEntry("01", "First");
    const entries = [firstEntry, proposalEntry("02", "Second"), proposalEntry("03", "Third")];
    const executePlannerProposal = vi
      .fn<CoordinatorProposalDecisionPort["executePlannerProposal"]>()
      .mockResolvedValueOnce({
        status: "declined",
        proposal: { ...firstEntry.proposal, status: "declined" },
      } as never)
      .mockResolvedValueOnce({
        status: "refused",
        reason: "proposal-changed",
        message: "Proposal already changed.",
      });

    const result = await declineCoordinatorProposalBatch({
      port: { executePlannerProposal },
      entries,
    });

    expect(result).toEqual({
      approved: 0,
      notStarted: 0,
      declined: 1,
      remaining: 2,
      failure: "Proposal already changed.",
    });
    expect(executePlannerProposal).toHaveBeenCalledTimes(2);
  });

  it("approves multiple proposals sequentially and stops on a refusal", async () => {
    const firstWorker = proposalEntry("11", "Worker A");
    const entries = [firstWorker, proposalEntry("12", "Worker B")];
    const coordinator = coordinatorThread();
    let sequence = 10;
    const port: CoordinatorProposalDecisionPort = {
      execute: vi.fn(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          return {
            kind: "checkout-prepared",
            projectId: command.projectId,
            bindingRevisionId: BINDING_ID,
            branches: ["main"],
          } as never;
        }
        return { kind: "branches-listed", branches: ["main"] } as never;
      }),
      executePlannerProposal: vi.fn(async (command) => {
        if (command.kind !== "confirm-planner-work-proposal") {
          return {
            status: "refused" as const,
            reason: "proposal-not-found" as const,
            message: "unexpected",
          };
        }
        if (String(command.proposalId).endsWith("12")) {
          return {
            status: "refused" as const,
            reason: "creation-not-started" as const,
            message: "Worker limit reached.",
          };
        }
        return {
          status: "confirmed",
          proposal: { ...firstWorker.proposal, status: "confirmed" },
          creation: {
            kind: "managed-thread-created",
            thread: decodeThreadWithCheckout({
              ...coordinator,
              id: command.creation.threadId,
              title: command.creation.title,
              coordinator: undefined,
            }),
          },
        } as never;
      }),
      putEvidence: vi.fn(
        async () =>
          ({
            contentId: "40000000-0000-4000-8000-000000000001",
            digest: "a".repeat(64),
            byteLength: 10,
          }) as never,
      ),
      executeOperation: vi.fn(
        async () =>
          ({
            kind: "provider-turn-state",
            state: "running",
          }) as never,
      ),
    };

    const result = await approveCoordinatorProposalBatch({
      port,
      entries,
      coordinator,
      uuid: () => `30000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      now: () => new Date(NOW),
    });

    expect(result).toEqual({
      approved: 1,
      notStarted: 0,
      declined: 0,
      remaining: 1,
      failure: "Worker limit reached.",
    });
  });

  it("reports created workers whose first turn did not start", async () => {
    const firstWorker = proposalEntry("21", "Worker 1");
    const secondWorker = proposalEntry("22", "Worker 2");
    const coordinator = coordinatorThread();
    const entries = [firstWorker, secondWorker];
    let turnCall = 0;
    let sequence = 20;
    const port: CoordinatorProposalDecisionPort = {
      execute: vi.fn(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          return {
            kind: "checkout-prepared",
            projectId: command.projectId,
            bindingRevisionId: BINDING_ID,
            branches: ["main"],
          } as never;
        }
        return { kind: "branches-listed", branches: ["main"] } as never;
      }),
      executePlannerProposal: vi.fn(async (command) => {
        if (command.kind !== "confirm-planner-work-proposal") {
          return {
            status: "refused" as const,
            reason: "proposal-not-found" as const,
            message: "unexpected",
          };
        }
        return {
          status: "confirmed",
          proposal: { ...firstWorker.proposal, id: command.proposalId, status: "confirmed" },
          creation: {
            kind: "managed-thread-created",
            thread: decodeThreadWithCheckout({
              ...coordinator,
              id: command.creation.threadId,
              title: command.creation.title,
              coordinator: undefined,
            }),
          },
        } as never;
      }),
      putEvidence: vi.fn(
        async () =>
          ({
            contentId: "40000000-0000-4000-8000-000000000001",
            digest: "a".repeat(64),
            byteLength: 10,
          }) as never,
      ),
      executeOperation: vi.fn(async () => {
        turnCall += 1;
        return (
          turnCall === 1
            ? { kind: "provider-turn-state", state: "running" }
            : {
                kind: "provider-turn-state",
                state: "failed",
                failure: { code: "provider-unavailable", message: "Provider is busy." },
              }
        ) as never;
      }),
    };

    const result = await approveCoordinatorProposalBatch({
      port,
      entries,
      coordinator,
      uuid: () => `30000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      now: () => new Date(NOW),
    });

    expect(result.approved).toBe(1);
    expect(result.notStarted).toBe(1);
    expect(result.failure).toBeUndefined();
    expect(result.notStartedWorkers).toHaveLength(1);
    expect(result.notStartedWorkers?.[0]).toMatchObject({
      title: "Worker 2",
      message: expect.stringContaining("Provider is busy."),
    });
  });
});
