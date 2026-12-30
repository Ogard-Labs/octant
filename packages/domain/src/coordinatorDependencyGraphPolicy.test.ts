import type { ProjectId, ThreadId, UtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  buildCoordinatorDependencyGraph,
  layerCoordinatorDependencyGraph,
  redactCoordinatorGraphForViewer,
} from "./coordinatorDependencyGraphPolicy";
import {
  evaluateCoordinatorDoneWhen,
  matchPullRequestCheckEvidence,
} from "./coordinatorDoneWhenPolicy";

const NOW = "2026-12-29T10:00:00.000Z" as UtcTimestamp;
const PROJECT_A = "10000000-0000-4000-8000-000000000001" as ProjectId;
const PROJECT_RESTRICTED = "10000000-0000-4000-8000-000000000009" as ProjectId;
const COORD_ID = "10000000-0000-4000-8000-000000000010" as ThreadId;
const BUILD_ID = "10000000-0000-4000-8000-000000000011" as ThreadId;
const SITE_ID = "10000000-0000-4000-8000-000000000012" as ThreadId;
const NOTES_ID = "10000000-0000-4000-8000-000000000013" as ThreadId;
const REVIEW_ID = "10000000-0000-4000-8000-000000000014" as ThreadId;
const UNRELATED_ID = "10000000-0000-4000-8000-000000000015" as ThreadId;

describe("coordinatorDependencyGraphPolicy", () => {
  it("builds split & join graph (build -> site + notes -> review) strictly from recorded facts", () => {
    const graph = buildCoordinatorDependencyGraph({
      workers: [
        {
          assignmentId: String(BUILD_ID),
          threadId: BUILD_ID,
          title: "Build release candidate",
          status: "settled",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          createdAt: NOW,
        },
        {
          assignmentId: String(SITE_ID),
          threadId: SITE_ID,
          title: "Update site",
          status: "working",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(BUILD_ID)],
          createdAt: NOW,
        },
        {
          assignmentId: String(NOTES_ID),
          threadId: NOTES_ID,
          title: "Draft release notes",
          status: "needs-you",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(BUILD_ID)],
          pendingRequest: {
            requestKey: "req-1",
            kind: "permission",
            summary: "Read CHANGELOG.md",
          },
          createdAt: NOW,
        },
      ],
      stagedStarts: [
        {
          stagedStartId: "20000000-0000-4000-8000-000000000001",
          assignmentId: String(REVIEW_ID),
          title: "Independent release review",
          outcome: "queued",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(SITE_ID), String(NOTES_ID)],
          queuedAt: NOW,
        },
      ],
      proposals: [],
    });

    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toEqual([
      { fromId: String(BUILD_ID), toId: String(SITE_ID), kind: "prerequisite" },
      { fromId: String(BUILD_ID), toId: String(NOTES_ID), kind: "prerequisite" },
      { fromId: String(SITE_ID), toId: String(REVIEW_ID), kind: "prerequisite" },
      { fromId: String(NOTES_ID), toId: String(REVIEW_ID), kind: "prerequisite" },
    ]);

    const reviewNode = graph.nodes.find((n) => n.assignmentId === String(REVIEW_ID));
    expect(reviewNode?.kind).toBe("queued");
    expect(reviewNode?.threadId).toBeUndefined();
    expect(reviewNode?.waitingReason?.kind).toBe("missing-prerequisites");

    const layers = layerCoordinatorDependencyGraph(graph.nodes, graph.edges);
    expect(layers).toEqual([
      { layerIndex: 0, nodeIds: [String(BUILD_ID)] },
      { layerIndex: 1, nodeIds: [String(SITE_ID), String(NOTES_ID)] },
      { layerIndex: 2, nodeIds: [String(REVIEW_ID)] },
    ]);
  });

  it("never infers dependencies from names, launch order, or ownership", () => {
    const graph = buildCoordinatorDependencyGraph({
      workers: [
        {
          assignmentId: String(BUILD_ID),
          threadId: BUILD_ID,
          title: "Step 1: Build",
          status: "settled",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          createdAt: "2026-12-29T10:00:00.000Z" as UtcTimestamp,
        },
        {
          assignmentId: String(SITE_ID),
          threadId: SITE_ID,
          title: "Step 2: Deploy after Build",
          status: "working",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          createdAt: "2026-12-29T10:05:00.000Z" as UtcTimestamp,
        },
      ],
      stagedStarts: [],
      proposals: [],
    });
    expect(graph.edges).toEqual([]);
  });

  it("keeps stable assignmentId from proposed -> queued -> dispatched and separates capacity waits from missing prerequisites", () => {
    const assignmentId = "30000000-0000-4000-8000-000000000001";
    const stagedId = "30000000-0000-4000-8000-000000000002";

    const proposedGraph = buildCoordinatorDependencyGraph({
      workers: [
        {
          assignmentId: String(BUILD_ID),
          threadId: BUILD_ID,
          title: "Build",
          status: "settled",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
        },
      ],
      stagedStarts: [],
      proposals: [
        {
          proposalId: assignmentId,
          assignmentId,
          title: "Follow-up check",
          status: "pending",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(BUILD_ID)],
        },
      ],
    });
    expect(proposedGraph.nodes.find((n) => n.assignmentId === assignmentId)?.kind).toBe("proposal");

    const capacityQueuedGraph = buildCoordinatorDependencyGraph({
      workers: [
        {
          assignmentId: String(BUILD_ID),
          threadId: BUILD_ID,
          title: "Build",
          status: "settled",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
        },
      ],
      stagedStarts: [
        {
          stagedStartId: stagedId,
          assignmentId,
          title: "Follow-up check",
          outcome: "queued",
          capacityWaitReason: "Waiting for worker slot (4 of 4 open).",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(BUILD_ID)],
        },
      ],
      proposals: [],
    });
    const capacityNode = capacityQueuedGraph.nodes.find((n) => n.assignmentId === assignmentId);
    expect(capacityNode?.kind).toBe("queued");
    expect(capacityNode?.waitingReason?.kind).toBe("capacity-wait");

    const dispatchedGraph = buildCoordinatorDependencyGraph({
      workers: [
        {
          assignmentId: String(BUILD_ID),
          threadId: BUILD_ID,
          title: "Build",
          status: "settled",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
        },
        {
          assignmentId,
          threadId: SITE_ID,
          title: "Follow-up check",
          status: "working",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(BUILD_ID)],
        },
      ],
      stagedStarts: [
        {
          stagedStartId: stagedId,
          assignmentId,
          title: "Follow-up check",
          outcome: "dispatched",
          workerThreadId: SITE_ID,
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(BUILD_ID)],
        },
      ],
      proposals: [],
    });
    expect(dispatchedGraph.nodes.filter((n) => n.assignmentId === assignmentId)).toHaveLength(1);
    const workerNode = dispatchedGraph.nodes.find((n) => n.assignmentId === assignmentId);
    expect(workerNode?.kind).toBe("worker");
    expect(workerNode?.threadId).toBe(SITE_ID);
  });

  it("distinguishes archived prerequisites, preserves failed branches, and keeps unrelated paths visible", () => {
    const graph = buildCoordinatorDependencyGraph({
      workers: [
        {
          assignmentId: String(BUILD_ID),
          threadId: BUILD_ID,
          title: "Archived build",
          status: "cancelled",
          archived: true,
          projectId: PROJECT_A,
          projectName: "Release 2.0",
        },
        {
          assignmentId: String(UNRELATED_ID),
          threadId: UNRELATED_ID,
          title: "Independent telemetry check",
          status: "working",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
        },
      ],
      stagedStarts: [
        {
          stagedStartId: "40000000-0000-4000-8000-000000000001",
          assignmentId: String(SITE_ID),
          title: "Update site",
          outcome: "blocked",
          blockReason: "Prerequisite was archived.",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(BUILD_ID)],
        },
      ],
      proposals: [],
    });

    const blocked = graph.nodes.find((n) => n.assignmentId === String(SITE_ID));
    expect(blocked?.status).toBe("blocked");
    expect(blocked?.waitingReason?.kind).toBe("prerequisite-archived");
    const unrelated = graph.nodes.find((n) => n.assignmentId === String(UNRELATED_ID));
    expect(unrelated?.status).toBe("working");
  });

  it("shows a worker whose first turn never began as blocked with the reason, and work after it as waiting on it", () => {
    const worker = {
      assignmentId: String(BUILD_ID),
      threadId: BUILD_ID,
      title: "Build release candidate",
      projectId: PROJECT_A,
      projectName: "Release 2.0",
      firstTurnNotStarted: "The worker was created, but its first turn did not start.",
      createdAt: NOW,
    } as const;
    const later = {
      stagedStartId: "90000000-0000-4000-8000-000000000002",
      assignmentId: String(SITE_ID),
      title: "Update site",
      projectId: PROJECT_A,
      projectName: "Release 2.0",
      after: [String(BUILD_ID)],
    } as const;
    const graph = buildCoordinatorDependencyGraph({
      workers: [{ ...worker, status: "finished" }],
      stagedStarts: [
        // The start that made the worker, recorded as blocked.
        {
          stagedStartId: "90000000-0000-4000-8000-000000000001",
          assignmentId: String(BUILD_ID),
          title: "Build release candidate",
          outcome: "blocked",
          workerThreadId: BUILD_ID,
          blockReason: "Turns are unavailable.",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [],
        },
        later,
      ],
      proposals: [],
    });
    const made = graph.nodes.find((node) => node.assignmentId === String(BUILD_ID));
    expect(made?.kind).toBe("worker");
    expect(made?.status).toBe("blocked");
    expect(made?.waitingReason?.message).toBe(
      "The worker was created, but its first turn did not start.",
    );
    const waiting = graph.nodes.find((node) => node.assignmentId === String(SITE_ID));
    expect(waiting?.status).toBe("queued");
    expect(waiting?.waitingReason?.prerequisiteIds).toEqual([String(BUILD_ID)]);

    // With the thread deleted, the record of a first turn that did not begin
    // is all the host knows. The node keeps it and does not turn finished.
    const deleted = buildCoordinatorDependencyGraph({
      workers: [],
      stagedStarts: [
        {
          stagedStartId: "90000000-0000-4000-8000-000000000001",
          assignmentId: String(BUILD_ID),
          title: "Build release candidate",
          outcome: "blocked",
          workerThreadId: BUILD_ID,
          blockReason: "Turns are unavailable.",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [],
        },
      ],
      proposals: [],
    });
    const gone = deleted.nodes.find((node) => node.assignmentId === String(BUILD_ID));
    expect(gone?.status).toBe("blocked");
    expect(gone?.waitingReason?.message).toBe("Turns are unavailable.");

    // A turn that began since ends the block: the worker reads by its thread.
    const running = buildCoordinatorDependencyGraph({
      workers: [{ ...worker, status: "working" }],
      stagedStarts: [later],
      proposals: [],
    });
    expect(running.nodes.find((node) => node.assignmentId === String(BUILD_ID))?.status).toBe(
      "working",
    );
  });

  it("redacts restricted destination details and worker content per viewer access", () => {
    const redacted = redactCoordinatorGraphForViewer(
      {
        coordinatorThreadId: COORD_ID,
        projectId: PROJECT_A,
        startingMode: "propose-for-approval",
        observedAt: NOW,
        earlierSpend: {
          reportedWorkerCount: 0,
          apiEquivalentWorkerCount: 0,
          unpricedWorkerCount: 0,
          currency: "USD",
        },
        nodes: [
          {
            assignmentId: String(SITE_ID),
            kind: "worker",
            status: "working",
            title: "Secret infra fix",
            summary: "Rotate internal staging credentials.",
            threadId: SITE_ID,
            destination: {
              projectId: PROJECT_RESTRICTED,
              projectName: "Secret Infra",
              folder: "/srv/secret",
              branchBase: "prod",
            },
            modelName: "Claude Sonnet 4.6",
            accessLevel: "approval-gated",
          },
        ],
        edges: [],
        fallbackReviews: [],
        doneWhen: [],
        automaticRecords: [],
      },
      (projectId) => String(projectId) === String(PROJECT_A),
    );

    const node = redacted.nodes[0];
    expect(node?.restricted).toBe(true);
    expect(node?.destination.restricted).toBe(true);
    expect(node?.destination.projectName).toBe("Restricted destination");
    expect(node?.destination.folder).toBeUndefined();
    expect(node?.summary).toBeUndefined();
    expect(node?.threadId).toBeUndefined();
  });

  it("leaves out the start record and the replacement offer of a worker the host names as hidden, even when both were saved under a visible Project", () => {
    const record = {
      dispatchMode: "automatic" as const,
      assignmentId: String(SITE_ID),
      workerThreadId: SITE_ID,
      title: "Secret infra fix",
      destinationProjectId: PROJECT_A,
      destinationProjectName: "Release 2.0",
      branchBase: "prod",
      providerInstanceId: "50000000-0000-4000-8000-000000000001" as never,
      providerName: "Anthropic",
      modelId: "claude-sonnet-4-6" as never,
      modelName: "Claude Sonnet 4.6",
      selectionReason: "Needs the infra runbook.",
      accessLevel: "approval-gated" as const,
      prerequisites: [],
      recordedAt: NOW,
    };
    const snapshot = {
      coordinatorThreadId: COORD_ID,
      projectId: PROJECT_A,
      startingMode: "start-without-asking" as const,
      observedAt: NOW,
      earlierSpend: {
        reportedWorkerCount: 0,
        apiEquivalentWorkerCount: 0,
        unpricedWorkerCount: 0,
        currency: "USD" as const,
      },
      nodes: [],
      edges: [],
      // An offer made while the worker was still in Project A keeps that
      // Project on it after the worker moves.
      fallbackReviews: [
        {
          fallbackId: "fallback-1",
          projectId: PROJECT_A,
          workerThreadId: SITE_ID,
          workerTitle: "Secret infra fix",
          failedModelName: "GPT-5",
          proposedModelName: "Claude Opus 4.6",
          status: "superseded",
        } as never,
      ],
      doneWhen: [
        {
          itemKey: `thread-done:${String(SITE_ID)}`,
          kind: "thread-done" as const,
          label: "Secret infra fix",
          met: false,
          statusReason: "Not settled yet.",
          workerThreadId: SITE_ID,
        },
      ],
      automaticRecords: [record],
    };
    const canView = (projectId: unknown) => String(projectId) === String(PROJECT_A);

    const open = redactCoordinatorGraphForViewer(snapshot, canView);
    expect(open.automaticRecords[0]?.title).toBe("Secret infra fix");
    expect(open.fallbackReviews).toHaveLength(1);
    expect(open.doneWhen).toHaveLength(1);

    // The start record names the model, provider, role and access level, and
    // the offer names the title and both models, so both are left out whole.
    const hidden = redactCoordinatorGraphForViewer(snapshot, canView, new Set([String(SITE_ID)]));
    expect(hidden.automaticRecords).toHaveLength(0);
    expect(hidden.fallbackReviews).toHaveLength(0);
    expect(hidden.doneWhen).toHaveLength(0);
    expect(JSON.stringify(hidden)).not.toContain("Secret infra fix");
  });

  it("matches PR checks strictly to exact repository, PR number, and current headSha", () => {
    const headSha = "a".repeat(40);
    const staleSha = "b".repeat(40);

    const stale = matchPullRequestCheckEvidence({
      expected: {
        repositoryOwner: "octo",
        repositoryName: "site",
        number: 42,
        headSha,
      },
      observed: {
        repositoryOwner: "octo",
        repositoryName: "site",
        number: 42,
        headSha,
        checksHeadSha: staleSha,
        requiredChecks: "green",
      },
    });
    expect(stale.status).toBe("stale-revision");
    expect(stale.met).toBe(false);

    const wrongRepo = matchPullRequestCheckEvidence({
      expected: {
        repositoryOwner: "octo",
        repositoryName: "site",
        number: 42,
        headSha,
      },
      observed: {
        repositoryOwner: "other",
        repositoryName: "site",
        number: 42,
        headSha,
        checksHeadSha: headSha,
        requiredChecks: "green",
      },
    });
    expect(wrongRepo.status).toBe("repository-mismatch");
    expect(wrongRepo.met).toBe(false);

    const evaluated = evaluateCoordinatorDoneWhen(
      {
        items: [
          {
            kind: "pull-request-checks-green",
            repositoryOwner: "octo",
            repositoryName: "site",
            number: 42,
          },
          {
            kind: "thread-done",
            threadId: NOTES_ID,
          },
        ],
      },
      {
        pullRequests: new Map([
          [
            "octo/site#42",
            {
              status: "observed",
              state: "open",
              requiredChecks: "green",
              repositoryOwner: "octo",
              repositoryName: "site",
              number: 42,
              headSha,
              checksHeadSha: staleSha,
            },
          ],
        ]),
        threads: new Map([[String(NOTES_ID), "not-done"]]),
      },
    );

    expect(evaluated.status).toBe("unmet");
    if (evaluated.status !== "unmet") return;
    expect(evaluated.unmet).toHaveLength(2);
    expect(evaluated.unmet[0]).toMatch(/older revision|stale/i);
    expect(evaluated.unmet[1]).toMatch(/not settled/i);
  });

  it("keeps stable canonical proposal assignmentId when an immediately approved proposal dispatches to a distinct worker threadId", () => {
    const proposalId = "50000000-0000-4000-8000-000000000088";
    const dispatchedWorkerId = "10000000-0000-4000-8000-000000000099" as ThreadId;

    const beforeApproval = buildCoordinatorDependencyGraph({
      workers: [],
      stagedStarts: [],
      proposals: [
        {
          proposalId,
          assignmentId: proposalId,
          title: "Update site",
          status: "pending",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          proposedAt: NOW,
        },
      ],
    });
    expect(beforeApproval.nodes).toHaveLength(1);
    expect(beforeApproval.nodes[0]?.assignmentId).toBe(proposalId);

    const afterImmediateApproval = buildCoordinatorDependencyGraph({
      workers: [
        {
          assignmentId: String(dispatchedWorkerId),
          threadId: dispatchedWorkerId,
          title: "Update site",
          status: "working",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          createdAt: NOW,
        },
      ],
      stagedStarts: [],
      proposals: [
        {
          proposalId,
          assignmentId: proposalId,
          title: "Update site",
          status: "confirmed",
          createdThreadId: dispatchedWorkerId,
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          proposedAt: NOW,
        },
      ],
    });
    expect(afterImmediateApproval.nodes).toHaveLength(1);
    expect(afterImmediateApproval.nodes[0]?.assignmentId).toBe(proposalId);
    expect(afterImmediateApproval.nodes[0]?.kind).toBe("worker");
    expect(afterImmediateApproval.nodes[0]?.threadId).toBe(dispatchedWorkerId);
    expect(afterImmediateApproval.nodes[0]?.proposalId).toBe(proposalId);
  });

  it("omits restricted worker titles, summaries, and details from Done when completion evidence even when the home Project is visible", () => {
    const redacted = redactCoordinatorGraphForViewer(
      {
        coordinatorThreadId: COORD_ID,
        projectId: PROJECT_A,
        startingMode: "propose-for-approval",
        observedAt: NOW,
        earlierSpend: {
          reportedWorkerCount: 0,
          apiEquivalentWorkerCount: 0,
          unpricedWorkerCount: 0,
          currency: "USD",
        },
        nodes: [
          {
            assignmentId: String(BUILD_ID),
            kind: "worker",
            status: "working",
            title: "Public build",
            threadId: BUILD_ID,
            destination: { projectId: PROJECT_A, projectName: "Release 2.0" },
          },
          {
            assignmentId: String(SITE_ID),
            kind: "worker",
            status: "needs-you",
            title: "Secret payroll migration",
            summary: "Rotate private billing keys.",
            threadId: SITE_ID,
            destination: { projectId: PROJECT_RESTRICTED, projectName: "Secret Payroll" },
          },
        ],
        edges: [],
        fallbackReviews: [],
        doneWhen: [
          {
            itemKey: `thread-done:${String(BUILD_ID)}`,
            kind: "thread-done",
            label: "Public build",
            met: false,
            statusReason: "Not settled yet.",
            workerThreadId: BUILD_ID,
            settled: false,
          },
          {
            itemKey: `thread-done:${String(SITE_ID)}`,
            kind: "thread-done",
            label: "Secret payroll migration",
            met: false,
            statusReason: "Waiting on request (Approve secret payroll key export) before settling.",
            workerThreadId: SITE_ID,
            pendingRequestKey: `code:${String(SITE_ID)}:req-secret`,
            settled: false,
          },
          {
            itemKey: "pull-request-checks-green:secret-org/payroll#99",
            kind: "pull-request-checks-green",
            label: "Required checks on secret-org/payroll#99",
            met: false,
            statusReason: "Required checks are pending on the current revision.",
            workerThreadId: SITE_ID,
            repositoryOwner: "secret-org",
            repositoryName: "payroll",
            pullRequestNumber: 99,
          },
        ],
        automaticRecords: [],
      },
      (projectId) => String(projectId) === String(PROJECT_A),
    );

    expect(redacted.doneWhen).toHaveLength(1);
    expect(redacted.doneWhen[0]?.workerThreadId).toBe(BUILD_ID);
    const serialized = JSON.stringify(redacted.doneWhen);
    expect(serialized).not.toContain("Secret payroll");
    expect(serialized).not.toContain("payroll");
    expect(serialized).not.toContain("req-secret");
  });

  it("retains terminal worker state when a dispatched staged start or confirmed proposal leaves the active roster", () => {
    const stagedId = "70000000-0000-4000-8000-000000000091";
    const proposalId = "70000000-0000-4000-8000-000000000092";
    const archivedWorkerC = "20000000-0000-4000-8000-000000000091" as ThreadId;
    const archivedWorkerD = "20000000-0000-4000-8000-000000000092" as ThreadId;

    const graph = buildCoordinatorDependencyGraph({
      workers: [
        {
          assignmentId: String(BUILD_ID),
          threadId: BUILD_ID,
          title: "Step A",
          status: "settled",
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          createdAt: NOW,
        },
      ],
      stagedStarts: [
        {
          stagedStartId: stagedId,
          assignmentId: stagedId,
          title: "Step C",
          outcome: "dispatched",
          workerThreadId: archivedWorkerC,
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          after: [String(BUILD_ID)],
          queuedAt: NOW,
        },
      ],
      proposals: [
        {
          proposalId,
          assignmentId: proposalId,
          title: "Step D",
          status: "confirmed",
          createdThreadId: archivedWorkerD,
          projectId: PROJECT_A,
          projectName: "Release 2.0",
          proposedAt: NOW,
        },
      ],
    });

    const nodeC = graph.nodes.find((node) => node.assignmentId === stagedId);
    expect(nodeC?.kind).toBe("worker");
    expect(nodeC?.status).toBe("finished");
    expect(nodeC?.status).not.toBe("queued");
    expect(nodeC?.waitingReason).toBeUndefined();
    expect(nodeC?.threadId).toBe(archivedWorkerC);

    const nodeD = graph.nodes.find((node) => node.assignmentId === proposalId);
    expect(nodeD?.kind).toBe("worker");
    expect(nodeD?.status).toBe("finished");
    expect(nodeD?.waitingReason).toBeUndefined();
    expect(nodeD?.threadId).toBe(archivedWorkerD);
  });
});
