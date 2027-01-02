import {
  decodeThreadWithCheckout,
  PROPOSAL_ONLY_DECLINED,
  type CodePlannerView,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  approveCoordinatorProposal,
  approveCoordinatorProposalBatch,
  coordinatorProposalApprovalBlock,
  coordinatorProposalPlaceFacts,
  declineCoordinatorProposalBatch,
  editCoordinatorProposal,
  setCoordinatorProposalBatchHold,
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

describe("approving a proposal for another Project from the coordinator's home", () => {
  const AWAY_ID = "10000000-0000-4000-8000-0000000000a1";
  function awayApproval(
    firstMessage: "sent" | "not-sent" | undefined,
    readable = true,
    workerOptions?: Record<string, unknown>,
  ) {
    const entry = proposalEntry("41", "Fix the site");
    const away: CodePlannerView["proposals"][number] = {
      ...entry,
      proposal: {
        ...entry.proposal,
        projectId: AWAY_ID as never,
        ...(workerOptions && { workerOptions: workerOptions as never }),
      },
    };
    const coordinator = coordinatorThread();
    const port = {
      execute: vi.fn(async () => {
        throw new Error("This window does not show that Project.");
      }),
      executePlannerProposal: vi.fn(async (command) => ({
        status: "confirmed",
        proposal: { ...away.proposal, status: "confirmed" },
        creation: {
          kind: "managed-thread-created",
          thread: decodeThreadWithCheckout({
            ...coordinator,
            id: command.creation.threadId,
            projectId: AWAY_ID,
            title: command.creation.title,
            coordinator: undefined,
          }),
        },
        ...(firstMessage === undefined ? {} : { firstMessage }),
      })),
      putEvidence: vi.fn(async () => {
        if (!readable) throw new Error("This window does not show that Project.");
        return {
          contentId: "40000000-0000-4000-8000-000000000001",
          digest: "a".repeat(64),
          byteLength: 10,
        };
      }),
      executeOperation: vi.fn(async () => ({ kind: "provider-turn-state", state: "running" })),
    };
    return {
      port,
      result: approveCoordinatorProposal({
        port: port as unknown as CoordinatorProposalDecisionPort,
        entry: away,
        coordinator,
        now: () => new Date(NOW),
        uuid: () => "50000000-0000-4000-8000-000000000001",
      }),
    };
  }

  it.each([
    [
      "the coordinator's model when the proposal names none",
      undefined,
      { providerInstanceId: PROVIDER_ID, modelId: "model-a", executionPolicy: "approval-gated" },
    ],
    [
      "the coordinator's model when the proposal names no provider with it",
      { modelId: "model-b", modelName: "Model B", modelOptionValues: { effort: "high" } },
      { providerInstanceId: PROVIDER_ID, modelId: "model-a", executionPolicy: "approval-gated" },
    ],
    [
      "what the proposal names",
      {
        providerInstanceId: "10000000-0000-4000-8000-0000000000b1",
        modelId: "model-b",
        modelName: "Model B",
        modelOptionValues: { effort: "high" },
        executionPolicy: "plan",
        branchBase: "trunk",
        destinationFolder: "/repos/site/docs",
      },
      {
        providerInstanceId: "10000000-0000-4000-8000-0000000000b1",
        modelId: "model-b",
        modelOptionValues: { effort: "high" },
        executionPolicy: "plan",
      },
    ],
  ])("sends only what the host uses: %s", async (_name, workerOptions, chosen) => {
    const { port, result } = awayApproval("sent", true, workerOptions);
    await result;
    expect(port.execute).not.toHaveBeenCalled();
    expect(port.executePlannerProposal.mock.calls).toEqual([
      [
        {
          kind: "confirm-planner-work-proposal",
          proposalId: "20000000-0000-4000-8000-000000000041",
          expectedVersion: 1,
          creation: {
            kind: "create-host-placed-worker",
            threadId: "50000000-0000-4000-8000-000000000001",
            projectId: AWAY_ID,
            title: "Fix the site",
            permissionPersistence: "current-session",
            ...chosen,
          },
        },
      ],
    ]);
  });

  it("prepares nothing there and sends no second message once the host sent it", async () => {
    const { port, result } = awayApproval("sent");
    expect(await result).toMatchObject({ status: "approved", thread: { projectId: AWAY_ID } });
    expect(port.execute).not.toHaveBeenCalled();
    expect(port.executePlannerProposal).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "confirm-planner-work-proposal",
        creation: expect.objectContaining({ projectId: AWAY_ID }),
      }),
    );
    expect(port.putEvidence).not.toHaveBeenCalled();
    expect(port.executeOperation).not.toHaveBeenCalled();
  });

  it.each([
    ["the host did not send it", "not-sent" as const],
    ["the window shows that Project, so the host leaves it to the client", undefined],
  ])("sends the first message once when %s", async (_name, firstMessage) => {
    const { port, result } = awayApproval(firstMessage);
    expect(await result).toMatchObject({ status: "approved" });
    expect(port.putEvidence).toHaveBeenCalledTimes(1);
    expect(port.putEvidence).toHaveBeenCalledWith(expect.anything(), "Implement Fix the site");
    expect(port.executeOperation).toHaveBeenCalledTimes(1);
  });

  it("says to open the worker when neither the host nor this window could send it", async () => {
    const { port, result } = awayApproval("not-sent", false);
    expect(await result).toMatchObject({
      status: "not-started",
      message: expect.stringContaining("Open it to retry."),
    });
    expect(port.executeOperation).not.toHaveBeenCalled();
  });
});

describe("where work for another Project goes", () => {
  it.each([
    [{ destinationFolder: "apps/site", branchBase: "trunk" }, ["Folder: apps/site", "Base: trunk"]],
    [{ baseFromDependency: true }, ["Branches from prerequisite"]],
    [undefined, ["Base: its own base branch"]],
  ] as const)("says %j as %j", (workerOptions, facts) => {
    expect(
      coordinatorProposalPlaceFacts({
        ...(workerOptions && { workerOptions: workerOptions as never }),
      }),
    ).toEqual(facts);
  });
});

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

  it("starts immediate proposals in parallel and queues prerequisite-gated proposals without creating their threads", async () => {
    const buildId = "20000000-0000-4000-8000-000000000090";
    const site = proposalEntry("31", "Update site");
    const notes = proposalEntry("32", "Draft release notes");
    const review: CodePlannerView["proposals"][number] = {
      ...proposalEntry("33", "Independent release review"),
      proposal: {
        ...proposalEntry("33", "Independent release review").proposal,
        workerOptions: {
          executionPolicy: "plan",
          task: "review",
          after: [String(site.proposal.id), String(notes.proposal.id)] as never,
        },
      },
    };
    const siteWithPrereq: CodePlannerView["proposals"][number] = {
      ...site,
      proposal: {
        ...site.proposal,
        workerOptions: { executionPolicy: "approval-gated", after: [buildId] as never },
      },
    };
    const notesWithPrereq: CodePlannerView["proposals"][number] = {
      ...notes,
      proposal: {
        ...notes.proposal,
        workerOptions: { executionPolicy: "approval-gated", after: [buildId] as never },
      },
    };

    const coordinator = coordinatorThread();
    const kinds: string[] = [];
    let sequence = 40;
    const port: CoordinatorProposalDecisionPort = {
      execute: vi.fn(async (command) =>
        command.kind === "prepare-code-project-checkout"
          ? ({
              kind: "checkout-prepared",
              projectId: command.projectId,
              bindingRevisionId: BINDING_ID,
              branches: ["main"],
            } as never)
          : ({ kind: "branches-listed", branches: ["main"] } as never),
      ),
      executePlannerProposal: vi.fn(async (command) => {
        kinds.push(command.kind);
        if (command.kind === "queue-planner-work-proposal") {
          return {
            status: "queued",
            proposal: { ...review.proposal, status: "queued" },
            stagedStartId: "90000000-0000-4000-8000-000000000033",
            waitingFor: [String(site.proposal.id), String(notes.proposal.id)],
          } as never;
        }
        if (command.kind === "confirm-planner-work-proposal") {
          return {
            status: "confirmed",
            proposal: { ...site.proposal, id: command.proposalId, status: "confirmed" },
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
        }
        return { status: "refused", reason: "proposal-not-found", message: "unexpected" } as never;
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
        async () => ({ kind: "provider-turn-state", state: "running" }) as never,
      ),
    };

    const result = await approveCoordinatorProposalBatch({
      port,
      entries: [review, siteWithPrereq, notesWithPrereq],
      coordinator,
      settledIds: new Set([buildId]),
      uuid: () => `30000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      now: () => new Date(NOW),
    });

    expect(result).toEqual({
      approved: 2,
      notStarted: 0,
      queued: 1,
      declined: 0,
      remaining: 0,
    });
    expect(kinds).toEqual([
      "confirm-planner-work-proposal",
      "confirm-planner-work-proposal",
      "queue-planner-work-proposal",
    ]);

    // A caller with no settled set cannot tell whether the build is done, so
    // it leaves that to the host. Every proposal that waits is queued.
    kinds.length = 0;
    const unknown = await approveCoordinatorProposalBatch({
      port,
      entries: [review, siteWithPrereq, notesWithPrereq],
      coordinator,
      uuid: () => `30000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      now: () => new Date(NOW),
    });
    expect(unknown).toEqual({ approved: 0, notStarted: 0, queued: 3, declined: 0, remaining: 0 });
    expect(kinds).toEqual([
      "queue-planner-work-proposal",
      "queue-planner-work-proposal",
      "queue-planner-work-proposal",
    ]);
  });

  it("edits, holds, and resumes proposals under expectedVersion", async () => {
    const entry = proposalEntry("51", "Update site");
    const executePlannerProposal = vi
      .fn<CoordinatorProposalDecisionPort["executePlannerProposal"]>()
      .mockResolvedValueOnce({ status: "updated", proposal: entry.proposal } as never)
      .mockResolvedValueOnce({ status: "updated", proposal: entry.proposal } as never)
      .mockResolvedValueOnce({ status: "updated", proposal: entry.proposal } as never);

    const edited = await editCoordinatorProposal({
      port: { executePlannerProposal },
      entry,
      executionPolicy: "approval-gated",
    });
    expect(edited.status).toBe("updated");

    const held = await setCoordinatorProposalBatchHold({
      port: { executePlannerProposal },
      entries: [entry],
      held: true,
    });
    expect(held).toEqual({ updated: 1, remaining: 0 });

    const resumed = await setCoordinatorProposalBatchHold({
      port: { executePlannerProposal },
      entries: [entry],
      held: false,
    });
    expect(resumed).toEqual({ updated: 1, remaining: 0 });
  });
});

describe("why a proposal cannot be approved", () => {
  const entry = (approvalBlocked: string) => ({ proposal: {}, approvalBlocked }) as never;

  it("says a reason and what is left, and says the reasonless sentence once", () => {
    expect(coordinatorProposalApprovalBlock(entry("You removed this place."))).toBe(
      "You removed this place. It can't be approved now, only declined.",
    );
    expect(coordinatorProposalApprovalBlock(entry(PROPOSAL_ONLY_DECLINED))).toBe(
      PROPOSAL_ONLY_DECLINED,
    );
  });
});
