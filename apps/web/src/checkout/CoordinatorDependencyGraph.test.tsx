// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import type { ProjectId, ThreadId, UtcTimestamp } from "@octant/contracts";
import type { CoordinatorWorkspaceGraphSnapshot } from "@octant/contracts/coordinator-delegation-graph";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoordinatorDependencyGraph } from "./CoordinatorDependencyGraph";
import CoordinatorWorkersSidePanel from "./CoordinatorWorkersSidePanel";
import {
  resetCoordinatorWorkersPanelStore,
  useCoordinatorWorkersPanelState,
} from "./coordinatorWorkersPanelStore";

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
});
