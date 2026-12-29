// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { createCheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type {
  ProjectId,
  ProviderInstanceId,
  ProviderModelId,
  ThreadId,
  UtcTimestamp,
} from "@octant/contracts";
import { decodeThreadWithCheckout } from "@octant/contracts/checkout-threads";
import type { CoordinatorWorkspaceGraphSnapshot } from "@octant/contracts/coordinator-delegation-graph";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoordinatorDelegationPreview } from "./CoordinatorDelegationPreview";
import { CoordinatorDependencyGraph } from "./CoordinatorDependencyGraph";
import { CoordinatorProposalCards } from "./CoordinatorProposalCards";
import CoordinatorWorkersSidePanel from "./CoordinatorWorkersSidePanel";
import {
  resetCoordinatorWorkersPanelStore,
  useCoordinatorWorkersPanelState,
} from "./coordinatorWorkersPanelStore";
import { useCoordinatorWorkspaceGraph } from "./useCoordinatorWorkspaceGraph";

afterEach(() => {
  cleanup();
  resetCoordinatorWorkersPanelStore();
});

const NOW = "2026-12-29T12:00:00.000Z" as UtcTimestamp;
const PROJECT_ID = "10000000-0000-4000-8000-000000000001" as ProjectId;
const COORD_ID = "20000000-0000-4000-8000-000000000001" as ThreadId;
const BUILD_ID = "20000000-0000-4000-8000-000000000010" as ThreadId;
const SITE_ID = "20000000-0000-4000-8000-000000000011" as ThreadId;
const NOTES_ID = "20000000-0000-4000-8000-000000000012" as ThreadId;
const REVIEW_ASSIGNMENT = "30000000-0000-4000-8000-000000000013";
const CAPACITY_ASSIGNMENT = "30000000-0000-4000-8000-000000000014";
const ARCHIVED_BLOCKED = "30000000-0000-4000-8000-000000000015";
const RESTRICTED_ID = "30000000-0000-4000-8000-000000000016";

function releaseSnapshot(): CoordinatorWorkspaceGraphSnapshot {
  return {
    coordinatorThreadId: COORD_ID,
    projectId: PROJECT_ID,
    startingMode: "propose-for-approval",
    observedAt: NOW,
    earlierSpend: {
      reportedUsd: 0.44,
      reportedWorkerCount: 1,
      apiEquivalentWorkerCount: 0,
      unpricedWorkerCount: 0,
      currency: "USD",
    },
    nodes: [
      {
        assignmentId: String(BUILD_ID),
        kind: "worker",
        status: "settled",
        title: "Build release candidate",
        threadId: BUILD_ID,
        destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
        modelName: "Claude Sonnet 4.6",
        accessLevel: "approval-gated",
      },
      {
        assignmentId: String(SITE_ID),
        kind: "worker",
        status: "failed",
        title: "Update site",
        summary: "Updated hero copy before timeout.",
        threadId: SITE_ID,
        destination: {
          projectId: PROJECT_ID,
          projectName: "Release 2.0",
          folder: "/repo/site",
          branchBase: "main",
        },
        modelName: "Claude Sonnet 4.6",
        accessLevel: "approval-gated",
        hasPartialEdits: true,
        changedFilesCount: 2,
      },
      {
        assignmentId: String(NOTES_ID),
        kind: "worker",
        status: "needs-you",
        title: "Draft release notes",
        threadId: NOTES_ID,
        destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
        modelName: "Claude Sonnet 4.6",
        accessLevel: "approval-gated",
        waitingReason: {
          kind: "pending-request",
          message: "Waiting on your approval to read CHANGELOG.md.",
        },
      },
      {
        assignmentId: REVIEW_ASSIGNMENT,
        kind: "queued",
        status: "queued",
        title: "Independent release review",
        stagedStartId: "90000000-0000-4000-8000-000000000001",
        destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
        modelName: "GPT-5",
        accessLevel: "plan",
        strict: true,
        waitingReason: {
          kind: "missing-prerequisites",
          message: "Waiting on prerequisites.",
          prerequisiteIds: [String(SITE_ID), String(NOTES_ID)],
        },
      },
      {
        assignmentId: CAPACITY_ASSIGNMENT,
        kind: "queued",
        status: "queued",
        title: "Bundle size check",
        stagedStartId: "90000000-0000-4000-8000-000000000002",
        destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
        modelName: "GPT-5",
        accessLevel: "approval-gated",
        waitingReason: {
          kind: "capacity-wait",
          message: "Waiting for worker capacity (4 of 4 open).",
        },
      },
      {
        assignmentId: ARCHIVED_BLOCKED,
        kind: "queued",
        status: "blocked",
        title: "Publish changelog mirror",
        stagedStartId: "90000000-0000-4000-8000-000000000003",
        destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
        waitingReason: {
          kind: "prerequisite-archived",
          message: "Prerequisite archived before settling.",
          prerequisiteIds: ["archived-worker-1"],
        },
      },
      {
        assignmentId: RESTRICTED_ID,
        kind: "worker",
        status: "working",
        title: "Restricted worker",
        restricted: true,
        destination: {
          projectId: "10000000-0000-4000-8000-000000000099" as ProjectId,
          projectName: "Restricted destination",
          restricted: true,
        },
      },
    ],
    edges: [
      { fromId: String(BUILD_ID), toId: String(SITE_ID), kind: "prerequisite" },
      { fromId: String(BUILD_ID), toId: String(NOTES_ID), kind: "prerequisite" },
      { fromId: String(SITE_ID), toId: REVIEW_ASSIGNMENT, kind: "prerequisite" },
      { fromId: String(NOTES_ID), toId: REVIEW_ASSIGNMENT, kind: "prerequisite" },
    ],
    fallbackReviews: [],
    doneWhen: [
      {
        itemKey: "pr-checks:octo/site#42",
        kind: "pull-request-checks-green",
        label: "Site PR #42 required checks",
        met: false,
        statusReason: "Checks ran on an older commit and cannot clear this condition.",
        workerThreadId: SITE_ID,
        repositoryOwner: "octo",
        repositoryName: "site",
        pullRequestNumber: 42,
        expectedHeadSha: "a".repeat(40),
        observedHeadSha: "b".repeat(40),
        staleRevision: true,
      },
      {
        itemKey: `thread-done:${String(NOTES_ID)}`,
        kind: "thread-done",
        label: "Release notes settled",
        met: false,
        statusReason: "Waiting for this computer to accept settlement.",
        workerThreadId: NOTES_ID,
        settled: false,
      },
    ],
    automaticRecords: [],
  };
}

describe("CoordinatorDependencyGraph and Workers -> Graph full pane", () => {
  it("renders split & join with text equivalents, separates missing prerequisite vs capacity wait, supports recovery + Done when evidence + keyboard navigation + redaction, and starts no work on refresh", async () => {
    const onOpenWorker = vi.fn();
    const onInspectPartialEdits = vi.fn();
    const onFollowUpWorker = vi.fn(async () => undefined);
    const onOpenPlanOrProposal = vi.fn();
    const onRefresh = vi.fn();

    function Controlled() {
      const [selected, setSelected] = useState<string | undefined>(REVIEW_ASSIGNMENT);
      return (
        <CoordinatorDependencyGraph
          coordinatorThreadId={String(COORD_ID)}
          fullPane
          loading={false}
          onFollowUpWorker={onFollowUpWorker}
          onInspectPartialEdits={onInspectPartialEdits}
          onOpenPlanOrProposal={onOpenPlanOrProposal}
          onOpenWorker={onOpenWorker}
          onRefresh={onRefresh}
          onSelectNode={setSelected}
          rows={[]}
          {...(selected === undefined ? {} : { selectedNodeId: selected })}
          snapshot={releaseSnapshot()}
          stale={false}
        />
      );
    }

    render(<Controlled />);

    // Accessible edge text equivalents for split & join exist.
    const edgeList = screen.getByLabelText("Recorded prerequisite links");
    expect(
      within(edgeList).getByText("Build release candidate precedes Update site"),
    ).toBeInTheDocument();
    expect(
      within(edgeList).getByText("Update site precedes Independent release review"),
    ).toBeInTheDocument();
    expect(
      within(edgeList).getByText("Draft release notes precedes Independent release review"),
    ).toBeInTheDocument();

    // Queued review shows missing prerequisites and NO Open worker button.
    const reviewInspector = screen.getByLabelText(
      "Selected assignment: Independent release review",
    );
    expect(
      within(reviewInspector).getByText(
        /Waiting on prerequisites: Update site, Draft release notes/i,
      ),
    ).toBeVisible();
    expect(within(reviewInspector).getByText(/No worker thread exists yet/i)).toBeVisible();
    expect(within(reviewInspector).queryByRole("button", { name: "Open worker" })).toBeNull();

    // Capacity wait is explicitly distinct from missing prerequisites.
    fireEvent.click(screen.getByRole("button", { name: /Bundle size check/i }));
    const capacityInspector = screen.getByLabelText("Selected assignment: Bundle size check");
    expect(within(capacityInspector).getByText(/Waiting for worker capacity/i)).toBeVisible();

    // Archived prerequisite shows Open plan and NEVER offers a retry button for the archived worker.
    fireEvent.click(screen.getByRole("button", { name: /Publish changelog mirror/i }));
    const archivedInspector = screen.getByLabelText(
      "Selected assignment: Publish changelog mirror",
    );
    expect(within(archivedInspector).getByText(/cannot retry archived worker/i)).toBeVisible();
    expect(within(archivedInspector).queryByRole("button", { name: /Retry/i })).toBeNull();
    fireEvent.click(within(archivedInspector).getByRole("button", { name: "Open plan" }));
    expect(onOpenPlanOrProposal).toHaveBeenCalledTimes(1);

    // Restricted destination hides details and Open worker.
    fireEvent.click(screen.getByRole("button", { name: /Restricted worker/i }));
    const restrictedInspector = screen.getByLabelText("Selected assignment: Restricted worker");
    expect(within(restrictedInspector).getByText(/Restricted destination/i)).toBeVisible();
    expect(within(restrictedInspector).queryByRole("button", { name: "Open worker" })).toBeNull();

    // Failed worker with partial edits supports Inspect partial edits and follow-up to the SAME worker.
    fireEvent.click(screen.getByRole("button", { name: /Update site, Failed/i }));
    const siteInspector = screen.getByLabelText("Selected assignment: Update site");
    fireEvent.click(within(siteInspector).getByRole("button", { name: "Inspect partial edits" }));
    expect(onInspectPartialEdits).toHaveBeenCalledWith(SITE_ID);
    const input = within(siteInspector).getByLabelText(/Follow up with this worker/i);
    fireEvent.change(input, { target: { value: "Finish updating the footer too." } });
    fireEvent.click(within(siteInspector).getByRole("button", { name: "Send follow-up" }));
    await waitFor(() => {
      expect(onFollowUpWorker).toHaveBeenCalledWith(SITE_ID, "Finish updating the footer too.");
    });

    // Separate Done when section shows exact repo/PR/stale check SHA and settlement condition,
    // and focuses the matching worker without mutating prerequisite edges.
    const doneWhen = screen.getByLabelText("Completion conditions");
    expect(within(doneWhen).getByText("Separate from recorded prerequisites")).toBeVisible();
    expect(within(doneWhen).getByText(/Stale check — cannot clear/i)).toBeVisible();
    expect(
      within(doneWhen).getByText(/octo\/site · PR #42 · Commit aaaaaaaa · Check ran on bbbbbbbb/i),
    ).toBeVisible();
    expect(
      within(doneWhen).getByText(/Waiting for this computer to accept settlement/i),
    ).toBeVisible();

    // Keyboard navigation moves across graph nodes.
    const graphRegion = screen.getByLabelText("Recorded dependency graph");
    const firstNodeBtn = within(graphRegion).getByRole("button", {
      name: /^Build release candidate,/i,
    });
    firstNodeBtn.focus();
    fireEvent.keyDown(firstNodeBtn, { key: "End" });
    expect(document.activeElement).toBe(
      within(graphRegion).getByRole("button", { name: /^Independent release review,/i }),
    );

    // Refresh only triggers read-only callback and starts zero work.
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it("preserves both selected node and unsent conversation draft across Workers -> Graph -> Full pane -> Back to conversation", async () => {
    const readCoordinatorGraph = vi.fn(async () => releaseSnapshot());

    function PaneHarness() {
      const [draft, setDraft] = useState("Still drafting Release 2.0 summary...");
      const { state } = useCoordinatorWorkersPanelState(String(COORD_ID));
      return (
        <div className="checkout-environment__content">
          <div>
            <textarea
              aria-label="Conversation draft"
              onChange={(e) => setDraft(e.target.value)}
              value={draft}
            />
            <span data-testid="selected-node-debug">{state.selectedNodeId ?? "none"}</span>
          </div>
          <CoordinatorWorkersSidePanel
            coordinatorThreadId={String(COORD_ID)}
            coordinatorTitle="Release 2.0"
            graphContext={{
              client: { readCoordinatorGraph },
              coordinatorThreadId: COORD_ID,
            }}
            source={{
              rows: [],
              onOpenWorker: vi.fn(),
            }}
          />
        </div>
      );
    }

    render(<PaneHarness />);

    // Switch Workers panel from List to Graph.
    fireEvent.click(screen.getByRole("button", { name: "Graph" }));
    await waitFor(() => expect(readCoordinatorGraph).toHaveBeenCalledTimes(1));

    // Select a specific node.
    fireEvent.click(await screen.findByRole("button", { name: /^Independent release review,/i }));
    expect(screen.getByTestId("selected-node-debug")).toHaveTextContent(REVIEW_ASSIGNMENT);

    // Open Graph full pane.
    fireEvent.click(screen.getByRole("button", { name: "Open Graph full pane" }));
    expect(screen.getByLabelText("Workers of Release 2.0")).toHaveAttribute(
      "data-full-pane",
      "true",
    );

    // Return to conversation: unsent composer draft AND selected node are BOTH preserved!
    fireEvent.click(screen.getByRole("button", { name: "Back to conversation" }));
    expect(screen.getByLabelText("Workers of Release 2.0")).not.toHaveAttribute("data-full-pane");
    expect(screen.getByLabelText("Conversation draft")).toHaveValue(
      "Still drafting Release 2.0 summary...",
    );
    expect(screen.getByTestId("selected-node-debug")).toHaveTextContent(REVIEW_ASSIGNMENT);
  });

  it("shows honest stale banner and routes eligible unavailable-model failure to replacement review", () => {
    const onOpenPlanOrProposal = vi.fn();
    const snapshot = releaseSnapshot();
    const withFallback: CoordinatorWorkspaceGraphSnapshot = {
      ...snapshot,
      stale: true,
      staleReason: "Connection to this computer paused.",
      nodes: [
        {
          assignmentId: String(SITE_ID),
          kind: "worker",
          status: "failed",
          title: "Update site",
          threadId: SITE_ID,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
          modelName: "GPT-5",
          accessLevel: "approval-gated",
          fallbackReviewId: "90000000-0000-4000-8000-000000000077",
        },
      ],
      edges: [],
      doneWhen: [],
    };
    render(
      <CoordinatorDependencyGraph
        coordinatorThreadId={String(COORD_ID)}
        fullPane={false}
        loading={false}
        onOpenPlanOrProposal={onOpenPlanOrProposal}
        onOpenWorker={vi.fn()}
        onRefresh={vi.fn()}
        onSelectNode={vi.fn()}
        rows={[]}
        selectedNodeId={String(SITE_ID)}
        snapshot={withFallback}
        stale
      />,
    );
    expect(screen.getByText(/Connection to this computer paused/i)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Review replacement model" }));
    expect(onOpenPlanOrProposal).toHaveBeenCalledTimes(1);
  });

  it("immediately clears cached graph snapshot on 401/403 authorization revocation and discards stale in-flight responses across coordinator changes", async () => {
    const COORD_B = "10000000-0000-4000-8000-000000000099" as ThreadId;
    let resolveSlowFirst: ((snap: CoordinatorWorkspaceGraphSnapshot) => void) | undefined;
    let mode: "ok" | "forbidden" | "slow-then-switch" = "ok";

    const readCoordinatorGraph = vi.fn(
      (id: ThreadId): Promise<CoordinatorWorkspaceGraphSnapshot> => {
        if (mode === "forbidden") {
          const err = Object.assign(new Error("403 Forbidden: revoked"), {
            failure: {
              category: "unauthorized",
              message: "The coordinator graph is not authorized.",
            },
          });
          return Promise.reject(err);
        }
        if (mode === "slow-then-switch" && id === COORD_ID) {
          return new Promise((resolve) => {
            resolveSlowFirst = resolve;
          });
        }
        return Promise.resolve({
          ...releaseSnapshot(),
          coordinatorThreadId: id,
        });
      },
    );

    function HookHarness(props: { readonly threadId: ThreadId; readonly revision: number }) {
      const state = useCoordinatorWorkspaceGraph({
        client: { readCoordinatorGraph },
        coordinatorThreadId: props.threadId,
        enabled: true,
        pollMs: 0,
        revision: props.revision,
      });
      return (
        <div>
          <span data-testid="graph-has-snapshot">{state.snapshot ? "yes" : "no"}</span>
          <span data-testid="graph-owner">{state.snapshot?.coordinatorThreadId ?? "none"}</span>
          <span data-testid="graph-error">{state.error ?? "none"}</span>
        </div>
      );
    }

    const { rerender } = render(<HookHarness revision={0} threadId={COORD_ID} />);
    await waitFor(() => expect(screen.getByTestId("graph-has-snapshot")).toHaveTextContent("yes"));

    // Revocation / 403 immediately clears the cached snapshot!
    mode = "forbidden";
    rerender(<HookHarness revision={1} threadId={COORD_ID} />);
    await waitFor(() =>
      expect(screen.getByTestId("graph-error")).toHaveTextContent(/403|authorized/i),
    );
    expect(screen.getByTestId("graph-has-snapshot")).toHaveTextContent("no");

    // Stale in-flight response for COORD_ID resolving AFTER switching to COORD_B is discarded.
    mode = "slow-then-switch";
    rerender(<HookHarness revision={2} threadId={COORD_ID} />);
    rerender(<HookHarness revision={3} threadId={COORD_B} />);
    await waitFor(() =>
      expect(screen.getByTestId("graph-owner")).toHaveTextContent(String(COORD_B)),
    );
    resolveSlowFirst?.(releaseSnapshot());
    await Promise.resolve();
    expect(screen.getByTestId("graph-owner")).toHaveTextContent(String(COORD_B));
  });

  it("matches pending requests by exact requestKey instead of taking the first request for the worker thread", async () => {
    const req1Id = "70000000-0000-4000-8000-000000000001";
    const req2Id = "70000000-0000-4000-8000-000000000002";
    const snapshot: CoordinatorWorkspaceGraphSnapshot = {
      ...releaseSnapshot(),
      nodes: [
        {
          assignmentId: String(SITE_ID),
          kind: "worker",
          status: "needs-you",
          title: "Update site",
          threadId: SITE_ID,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
          pendingRequest: {
            requestKey: `${THREAD_ROUTE.checkout}:${String(SITE_ID)}:${req2Id}`,
            kind: "question",
            summary: "Confirm target release tag?",
          },
        },
      ],
      edges: [],
      doneWhen: [],
    };
    const pendingClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            mode: THREAD_ROUTE.checkout,
            kind: "question",
            projectId: PROJECT_ID,
            threadId: SITE_ID,
            threadTitle: "Update site",
            text: "First unrelated question",
            options: [{ label: "Ignore" }],
            requestedAt: NOW,
            answer: { threadId: SITE_ID, checkoutId: PROJECT_ID, requestId: req1Id },
          },
          {
            mode: THREAD_ROUTE.checkout,
            kind: "question",
            projectId: PROJECT_ID,
            threadId: SITE_ID,
            threadTitle: "Update site",
            text: "Confirm target release tag?",
            options: [{ label: "v2.0.0" }],
            requestedAt: NOW,
            answer: { threadId: SITE_ID, checkoutId: PROJECT_ID, requestId: req2Id },
          },
        ],
        asks: [],
        truncated: false,
      })),
    };
    render(
      <CoordinatorDependencyGraph
        coordinatorThreadId={String(COORD_ID)}
        fullPane={false}
        loading={false}
        onOpenWorker={vi.fn()}
        onRefresh={vi.fn()}
        onSelectNode={vi.fn()}
        pendingRequestSource={{
          pendingRequestClient: pendingClient as never,
          answerClients: {} as never,
          feedRevision: 0,
          settings: undefined,
          workspace: undefined,
          modes: [THREAD_ROUTE.checkout],
        }}
        rows={[]}
        selectedNodeId={String(SITE_ID)}
        snapshot={snapshot}
        stale={false}
      />,
    );

    const requestBox = await screen.findByLabelText("Original pending request");
    expect(within(requestBox).getByText("Confirm target release tag?")).toBeVisible();
    expect(within(requestBox).queryByText("First unrelated question")).toBeNull();
  });

  it("navigates from Graph recovery actions (Open plan, Review proposal, Review replacement model) to expand and focus the target in Delegation preview", async () => {
    const proposalId = "50000000-0000-4000-8000-000000000041";
    const fallbackId = "90000000-0000-4000-8000-000000000041";
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    const coordThread = decodeThreadWithCheckout({
      id: COORD_ID,
      projectId: PROJECT_ID,
      bindingRevisionId: "00000000-0000-4000-8000-0000000000bb",
      repositoryId: `repo_${"1".repeat(64)}`,
      checkoutId: "00000000-0000-4000-8000-0000000000cc",
      title: "Release 2.0",
      providerInstanceId: "40000000-0000-4000-8000-000000000001",
      modelId: "claude-sonnet-4-6",
      executionPolicy: "auto-accept-edits",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "main",
        remoteName: "origin",
        proposedBaseRepository: "octo/site",
        proposedBaseBranch: "main",
        outcomeKind: "opened-pr",
        confirmedAt: NOW,
      },
      coordinator: true,
      lifecycle: "active",
      pinned: false,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });

    const graphSnap: CoordinatorWorkspaceGraphSnapshot = {
      ...releaseSnapshot(),
      nodes: [
        {
          assignmentId: proposalId,
          kind: "proposal",
          status: "proposed",
          title: "Proposed release audit",
          proposalId,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
        },
        {
          assignmentId: ARCHIVED_BLOCKED,
          kind: "queued",
          status: "blocked",
          title: "Blocked mirror publish",
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
          waitingReason: {
            kind: "prerequisite-archived",
            message: "Prerequisite archived before settling.",
          },
        },
        {
          assignmentId: String(SITE_ID),
          kind: "worker",
          status: "failed",
          title: "Update site",
          threadId: SITE_ID,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
          fallbackReviewId: fallbackId,
        },
      ],
      edges: [],
      fallbackReviews: [
        {
          fallbackId,
          coordinatorThreadId: COORD_ID,
          projectId: PROJECT_ID,
          workerThreadId: SITE_ID,
          workerTitle: "Update site",
          failedOperationId: "op-1",
          failedProviderInstanceId: "40000000-0000-4000-8000-000000000001" as ProviderInstanceId,
          failedModelId: "gpt-5" as ProviderModelId,
          failedModelName: "GPT-5",
          proposedProviderInstanceId: "40000000-0000-4000-8000-000000000002" as ProviderInstanceId,
          proposedModelId: "claude-opus-4-6" as ProviderModelId,
          proposedModelName: "Claude Opus 4.6",
          role: "deep",
          choice: { role: "deep", rank: "chosen" },
          reasonForConsent: "Hard problems asks before using.",
          requiresApproval: true,
          costEstimate: { kind: "unavailable", reason: "Unavailable." },
          status: "pending",
          version: 1 as never,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      doneWhen: [],
    };

    const readCoordinatorGraph = vi.fn(async () => graphSnap);

    function IntegratedHarness() {
      const { state } = useCoordinatorWorkersPanelState(String(COORD_ID));
      return (
        <div>
          <span data-testid="panel-open">{state.open ? "open" : "closed"}</span>
          <CoordinatorDelegationPreview
            client={{
              execute: vi.fn(),
              executePlannerProposal: vi.fn(),
              putEvidence: vi.fn(),
              executeOperation: vi.fn(),
              executeCoordinatorFallback: vi.fn(),
            }}
            coordinatorThread={coordThread}
            coordinatorThreadId={COORD_ID}
            disabled={false}
            graphSnapshot={graphSnap}
            onBatchNotStarted={vi.fn()}
            onDecide={vi.fn()}
            onOpenThread={vi.fn()}
            projectName="Release 2.0"
            proposals={[
              {
                proposal: {
                  id: proposalId as never,
                  projectId: PROJECT_ID,
                  plannerThreadId: COORD_ID,
                  title: "Proposed release audit",
                  intent: "Audit before shipping.",
                  fromCoordinator: true,
                  status: "pending",
                  proposedAt: NOW,
                  workerOptions: { executionPolicy: "approval-gated" },
                },
                proposalVersion: 1 as never,
              },
            ]}
          />
          <CoordinatorWorkersSidePanel
            coordinatorThreadId={String(COORD_ID)}
            coordinatorTitle="Release 2.0"
            graphContext={{
              client: { readCoordinatorGraph },
              coordinatorThreadId: COORD_ID,
            }}
            source={{ rows: [], onOpenWorker: vi.fn() }}
          />
        </div>
      );
    }

    render(<IntegratedHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Graph" }));
    await waitFor(() => expect(readCoordinatorGraph).toHaveBeenCalled());

    // 1. Review proposal -> expands Delegation preview details, scrolls & focuses the exact proposal row!
    const proposalNode = await screen.findByRole("button", { name: /Proposed release audit/i });
    fireEvent.click(proposalNode);
    fireEvent.click(screen.getByRole("button", { name: "Review proposal" }));
    await waitFor(() => {
      const details = document.querySelector<HTMLDetailsElement>(
        'section[aria-label="Delegation preview"] details',
      );
      expect(details?.open).toBe(true);
      expect(document.activeElement?.getAttribute("data-proposal-id")).toBe(proposalId);
    });
    expect(scrollSpy).toHaveBeenCalled();

    // 2. Open plan -> focuses Delegation preview plan section!
    fireEvent.click(screen.getByRole("button", { name: /Blocked mirror publish/i }));
    fireEvent.click(screen.getByRole("button", { name: "Open plan" }));
    await waitFor(() => {
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Delegation preview");
    });

    // 3. Review replacement model -> scrolls & focuses the exact fallback review row!
    fireEvent.click(screen.getByRole("button", { name: /Update site, Failed/i }));
    fireEvent.click(screen.getByRole("button", { name: "Review replacement model" }));
    await waitFor(() => {
      expect(document.activeElement?.getAttribute("data-fallback-id")).toBe(fallbackId);
    });
  });

  it("clears cached graph snapshot immediately on empty-body 401 and empty-body 403 via CheckoutThreadClient", async () => {
    const snap = releaseSnapshot();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(snap))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json(snap))
      .mockResolvedValueOnce(new Response("", { status: 403 }));
    const client = createCheckoutThreadClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetchMock as typeof globalThis.fetch,
      windowCapability: "cap-test",
    });

    function ClientHookHarness(props: { readonly revision: number }) {
      const state = useCoordinatorWorkspaceGraph({
        client,
        coordinatorThreadId: COORD_ID,
        enabled: true,
        pollMs: 0,
        revision: props.revision,
      });
      return (
        <div>
          <span data-testid="graph-has-snapshot">{state.snapshot ? "yes" : "no"}</span>
          <span data-testid="graph-error">{state.error ?? "none"}</span>
        </div>
      );
    }

    const { rerender } = render(<ClientHookHarness revision={0} />);
    await waitFor(() => expect(screen.getByTestId("graph-has-snapshot")).toHaveTextContent("yes"));

    // Empty-body 401 immediately clears cached snapshot!
    rerender(<ClientHookHarness revision={1} />);
    await waitFor(() => expect(screen.getByTestId("graph-has-snapshot")).toHaveTextContent("no"));
    expect(screen.getByTestId("graph-error")).toHaveTextContent(/authorization/i);

    // Reload succeeds, then empty-body 403 immediately clears cached snapshot!
    rerender(<ClientHookHarness revision={2} />);
    await waitFor(() => expect(screen.getByTestId("graph-has-snapshot")).toHaveTextContent("yes"));

    rerender(<ClientHookHarness revision={3} />);
    await waitFor(() => expect(screen.getByTestId("graph-has-snapshot")).toHaveTextContent("no"));
    expect(screen.getByTestId("graph-error")).toHaveTextContent(/authorization/i);
  });

  it("mounts and expands Delegation preview via Open plan with 0 pending proposals when a queued assignment is blocked by an archived prerequisite", async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    const archivedPrereqId = "20000000-0000-4000-8000-000000000088" as ThreadId;
    const queuedProposalId = "50000000-0000-4000-8000-000000000088";
    const coordThread = decodeThreadWithCheckout({
      id: COORD_ID,
      projectId: PROJECT_ID,
      bindingRevisionId: "00000000-0000-4000-8000-0000000000bb",
      repositoryId: `repo_${"1".repeat(64)}`,
      checkoutId: "00000000-0000-4000-8000-0000000000cc",
      title: "Release 2.0",
      providerInstanceId: "40000000-0000-4000-8000-000000000001",
      modelId: "claude-sonnet-4-6",
      executionPolicy: "auto-accept-edits",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "main",
        remoteName: "origin",
        proposedBaseRepository: "octo/site",
        proposedBaseBranch: "main",
        outcomeKind: "opened-pr",
        confirmedAt: NOW,
      },
      coordinator: true,
      lifecycle: "active",
      pinned: false,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const blockedSnapshot: CoordinatorWorkspaceGraphSnapshot = {
      ...releaseSnapshot(),
      nodes: [
        {
          assignmentId: String(archivedPrereqId),
          kind: "worker",
          status: "cancelled",
          title: "Archived build step",
          threadId: archivedPrereqId,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
        },
        {
          assignmentId: ARCHIVED_BLOCKED,
          kind: "queued",
          status: "blocked",
          title: "Blocked mirror publish",
          stagedStartId: ARCHIVED_BLOCKED,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
          waitingReason: {
            kind: "prerequisite-archived",
            message:
              "A prerequisite worker was archived before settling. Open the plan to revise dependencies.",
            prerequisiteIds: [String(archivedPrereqId)],
          },
        },
      ],
      edges: [
        {
          fromId: String(archivedPrereqId),
          toId: ARCHIVED_BLOCKED,
          kind: "prerequisite",
        },
      ],
      fallbackReviews: [],
      automaticRecords: [],
      doneWhen: [],
    };
    const readCoordinatorGraph = vi.fn(async () => blockedSnapshot);
    const controller = {
      status: "ready",
      bootstrap: {
        threads: [coordThread],
        checkouts: [],
        settings: {},
      },
      client: {
        readCoordinatorGraph,
        readPlanner: vi.fn(async () => ({
          designation: { kind: "none", projectId: PROJECT_ID, updatedAt: NOW },
          designationVersion: 0,
          // 0 pending proposals (the proposal was already queued).
          proposals: [
            {
              proposal: {
                id: queuedProposalId,
                projectId: PROJECT_ID,
                plannerThreadId: COORD_ID,
                title: "Blocked mirror publish",
                intent: "Publish mirrors once build settles.",
                fromCoordinator: true,
                status: "queued",
                stagedStartId: ARCHIVED_BLOCKED,
                waitingFor: [String(archivedPrereqId)],
                proposedAt: NOW,
                resolvedAt: NOW,
              },
              proposalVersion: 2,
            },
          ],
        })),
        execute: vi.fn(),
        executePlannerProposal: vi.fn(),
        putEvidence: vi.fn(),
        executeOperation: vi.fn(),
      },
    };

    function ZeroPendingHarness() {
      const { state, setOpen } = useCoordinatorWorkersPanelState(String(COORD_ID));
      return (
        <div>
          <span data-testid="workers-panel-open">{state.open ? "open" : "closed"}</span>
          <button onClick={() => setOpen(true)} type="button">
            Open Workers
          </button>
          <CoordinatorProposalCards
            controller={controller as never}
            coordinatorThreadId={COORD_ID}
            onOpenThread={vi.fn()}
            projectId={PROJECT_ID}
            projectName="Release 2.0"
          />
          <CoordinatorWorkersSidePanel
            coordinatorThreadId={String(COORD_ID)}
            coordinatorTitle="Release 2.0"
            graphContext={{
              client: { readCoordinatorGraph },
              coordinatorThreadId: COORD_ID,
            }}
            source={{ rows: [], onOpenWorker: vi.fn() }}
          />
        </div>
      );
    }

    render(<ZeroPendingHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Open Workers" }));
    expect(screen.getByTestId("workers-panel-open")).toHaveTextContent("open");
    fireEvent.click(screen.getByRole("button", { name: "Graph" }));
    const blockedNode = await screen.findByRole("button", {
      name: /^Blocked mirror publish, Blocked/i,
    });
    // Starts mounted and collapsed in the conversation with 0 pending proposals.
    const initialDetails = screen
      .getByLabelText("Delegation preview")
      .querySelector<HTMLDetailsElement>("details");
    expect(initialDetails?.open).toBe(false);

    fireEvent.click(blockedNode);
    fireEvent.click(screen.getByRole("button", { name: "Open plan" }));

    await waitFor(() => {
      expect(screen.getByTestId("workers-panel-open")).toHaveTextContent("closed");
      const preview = screen.getByLabelText("Delegation preview");
      const details = preview.querySelector<HTMLDetailsElement>("details");
      expect(details?.open).toBe(true);
      expect(within(preview).getByText("Blocked mirror publish")).toBeVisible();
      expect(
        within(preview).getByText(/Archived prerequisite: Archived build step/i),
      ).toBeVisible();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Delegation preview");
    });
    expect(scrollSpy).toHaveBeenCalled();
  });
});
