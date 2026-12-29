import {
  decodeCodePlannerProposalCommand,
  decodeCodePlannerProposalOutcome,
  decodeCodePlannerView,
} from "./codePlanner";
import {
  decodeCoordinatorFallbackCommand,
  decodeCoordinatorFallbackOutcome,
  decodeCoordinatorWorkspaceGraphSnapshot,
} from "./coordinatorDelegationGraph";
import { describe, expect, it } from "vitest";

const NOW = "2026-12-29T10:00:00.000Z";
const PROJECT_ID = "10000000-0000-4000-8000-000000000001";
const COORDINATOR_ID = "10000000-0000-4000-8000-000000000002";
const WORKER_ID = "10000000-0000-4000-8000-000000000003";
const PROPOSAL_ID = "10000000-0000-4000-8000-000000000004";
const STAGED_ID = "10000000-0000-4000-8000-000000000005";
const PROVIDER_ID = "10000000-0000-4000-8000-000000000006";
const FALLBACK_ID = "10000000-0000-4000-8000-000000000007";

describe("coordinator delegation preview and dependency graph contracts", () => {
  it("decodes versioned pre-approval edit, hold, resume, and queue proposal commands", () => {
    const edit = decodeCodePlannerProposalCommand({
      kind: "edit-planner-work-proposal",
      proposalId: PROPOSAL_ID,
      expectedVersion: 2,
      providerInstanceId: PROVIDER_ID,
      modelId: "claude-sonnet-4-6",
      executionPolicy: "approval-gated",
      strict: false,
    });
    expect(edit.kind).toBe("edit-planner-work-proposal");

    const hold = decodeCodePlannerProposalCommand({
      kind: "hold-planner-work-proposal",
      proposalId: PROPOSAL_ID,
      expectedVersion: 3,
      reason: "Review estimates first",
    });
    expect(hold.kind).toBe("hold-planner-work-proposal");

    const resume = decodeCodePlannerProposalCommand({
      kind: "resume-planner-work-proposal",
      proposalId: PROPOSAL_ID,
      expectedVersion: 4,
    });
    expect(resume.kind).toBe("resume-planner-work-proposal");

    const queue = decodeCodePlannerProposalCommand({
      kind: "queue-planner-work-proposal",
      proposalId: PROPOSAL_ID,
      expectedVersion: 5,
    });
    expect(queue.kind).toBe("queue-planner-work-proposal");
  });

  it("decodes queued planner proposals and held metadata in planner views", () => {
    const view = decodeCodePlannerView({
      designation: { kind: "none", projectId: PROJECT_ID, updatedAt: NOW },
      designationVersion: 1,
      proposals: [
        {
          proposalVersion: 3,
          proposal: {
            id: PROPOSAL_ID,
            projectId: PROJECT_ID,
            plannerThreadId: COORDINATOR_ID,
            fromCoordinator: true,
            title: "Independent release review",
            intent: "Review release changes read-only.",
            status: "queued",
            proposedAt: NOW,
            resolvedAt: NOW,
            stagedStartId: STAGED_ID,
            waitingFor: [WORKER_ID],
            workerOptions: {
              task: "review",
              executionPolicy: "plan",
              strict: true,
              branchBase: "main",
              after: [WORKER_ID],
            },
          },
        },
      ],
    });
    expect(view.proposals[0]?.proposal.status).toBe("queued");

    const outcome = decodeCodePlannerProposalOutcome({
      status: "refused",
      reason: "incompatible-access",
      message: "Strict read-only cannot edit files.",
    });
    expect(outcome.status).toBe("refused");
  });

  it("decodes versioned first-turn fallback commands and outcomes", () => {
    const approve = decodeCoordinatorFallbackCommand({
      kind: "approve-first-turn-fallback",
      coordinatorThreadId: COORDINATOR_ID,
      fallbackId: FALLBACK_ID,
      expectedVersion: 1,
    });
    expect(approve.kind).toBe("approve-first-turn-fallback");

    const outcome = decodeCoordinatorFallbackOutcome({
      status: "already-running",
      message: "Replacement model is already running.",
      review: {
        fallbackId: FALLBACK_ID,
        coordinatorThreadId: COORDINATOR_ID,
        projectId: PROJECT_ID,
        workerThreadId: WORKER_ID,
        workerTitle: "Update site",
        failedOperationId: "op-1",
        failedProviderInstanceId: PROVIDER_ID,
        failedModelId: "gpt-5",
        failedModelName: "GPT-5",
        proposedProviderInstanceId: PROVIDER_ID,
        proposedModelId: "claude-sonnet-4-6",
        proposedModelName: "Claude Sonnet 4.6",
        role: "default",
        choice: { role: "default", rank: "chosen", why: "first request failed before any work" },
        reasonForConsent: "Role requires approval before switching models.",
        requiresApproval: true,
        costEstimate: { kind: "unavailable", reason: "No standard price data applies." },
        status: "running",
        version: 2,
        createdAt: NOW,
        updatedAt: NOW,
      },
    });
    expect(outcome.status).toBe("already-running");
  });

  it("decodes a full dependency graph snapshot and rejects negative spend", () => {
    const snapshot = decodeCoordinatorWorkspaceGraphSnapshot({
      coordinatorThreadId: COORDINATOR_ID,
      projectId: PROJECT_ID,
      startingMode: "propose-for-approval",
      observedAt: NOW,
      earlierSpend: {
        reportedUsd: 0.42,
        reportedWorkerCount: 1,
        apiEquivalentWorkerCount: 0,
        unpricedWorkerCount: 0,
        currency: "USD",
      },
      nodes: [
        {
          assignmentId: WORKER_ID,
          kind: "worker",
          status: "settled",
          title: "Build release candidate",
          threadId: WORKER_ID,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
          modelName: "Claude Sonnet 4.6",
          accessLevel: "approval-gated",
        },
        {
          assignmentId: PROPOSAL_ID,
          kind: "queued",
          status: "queued",
          title: "Read-only release review",
          proposalId: PROPOSAL_ID,
          stagedStartId: STAGED_ID,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
          modelName: "GPT-5",
          accessLevel: "plan",
          strict: true,
          waitingReason: {
            kind: "missing-prerequisites",
            message: "Waiting on prerequisites.",
            prerequisiteIds: [WORKER_ID],
          },
        },
      ],
      edges: [{ fromId: WORKER_ID, toId: PROPOSAL_ID, kind: "prerequisite" }],
      fallbackReviews: [],
      doneWhen: [
        {
          itemKey: "pr-checks:octo/site#42",
          kind: "pull-request-checks-green",
          label: "Site PR #42 checks",
          met: false,
          statusReason: "Checks ran on an older commit.",
          workerThreadId: WORKER_ID,
          repositoryOwner: "octo",
          repositoryName: "site",
          pullRequestNumber: 42,
          expectedHeadSha: "a".repeat(40),
          observedHeadSha: "b".repeat(40),
          staleRevision: true,
        },
      ],
      automaticRecords: [],
    });
    expect(snapshot.nodes).toHaveLength(2);
    expect(snapshot.edges).toHaveLength(1);
    expect(snapshot.doneWhen[0]?.staleRevision).toBe(true);

    expect(() =>
      decodeCoordinatorWorkspaceGraphSnapshot({
        ...snapshot,
        earlierSpend: { ...snapshot.earlierSpend, reportedUsd: -1 },
      }),
    ).toThrow();
  });

  it("aligns worker title schema length to 200 characters across graph nodes, fallback reviews, and automatic routing records", () => {
    const title161 = "A".repeat(161);
    const title200 = "B".repeat(200);
    const title201 = "C".repeat(201);

    const decoded = decodeCoordinatorWorkspaceGraphSnapshot({
      coordinatorThreadId: COORDINATOR_ID,
      projectId: PROJECT_ID,
      startingMode: "start-without-asking",
      observedAt: NOW,
      earlierSpend: {
        reportedWorkerCount: 0,
        apiEquivalentWorkerCount: 0,
        unpricedWorkerCount: 0,
        currency: "USD",
      },
      nodes: [
        {
          assignmentId: WORKER_ID,
          kind: "worker",
          status: "working",
          title: title161,
          threadId: WORKER_ID,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
        },
        {
          assignmentId: PROPOSAL_ID,
          kind: "proposal",
          status: "proposed",
          title: title200,
          proposalId: PROPOSAL_ID,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
        },
      ],
      edges: [],
      fallbackReviews: [
        {
          fallbackId: FALLBACK_ID,
          coordinatorThreadId: COORDINATOR_ID,
          projectId: PROJECT_ID,
          workerThreadId: WORKER_ID,
          workerTitle: title200,
          failedOperationId: "op-1",
          failedProviderInstanceId: PROVIDER_ID,
          failedModelId: "gpt-5",
          failedModelName: "GPT-5",
          proposedProviderInstanceId: PROVIDER_ID,
          proposedModelId: "claude-sonnet-4-6",
          proposedModelName: "Claude Sonnet 4.6",
          role: "default",
          choice: { role: "default", rank: { fallback: 1 } },
          reasonForConsent: "Hard problems asks before using.",
          requiresApproval: true,
          costEstimate: { kind: "unavailable", reason: "No price table." },
          status: "pending",
          version: 1,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      doneWhen: [],
      automaticRecords: [
        {
          dispatchMode: "automatic",
          assignmentId: WORKER_ID,
          workerThreadId: WORKER_ID,
          title: title200,
          destinationProjectId: PROJECT_ID,
          destinationProjectName: "Release 2.0",
          providerInstanceId: PROVIDER_ID,
          providerName: "OpenAI",
          modelId: "gpt-5",
          modelName: "GPT-5",
          accessLevel: "approval-gated",
          prerequisites: [],
          recordedAt: NOW,
        },
      ],
    });
    expect(decoded.nodes[0]?.title).toBe(title161);
    expect(decoded.nodes[1]?.title).toBe(title200);
    expect(decoded.fallbackReviews[0]?.workerTitle).toBe(title200);
    expect(decoded.automaticRecords[0]?.title).toBe(title200);
    expect(decoded.automaticRecords[0]?.dispatchMode).toBe("automatic");

    expect(() =>
      decodeCoordinatorWorkspaceGraphSnapshot({
        ...decoded,
        nodes: [{ ...decoded.nodes[0]!, title: title201 }],
      }),
    ).toThrow();
  });
});
