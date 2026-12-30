import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { CodeBoardCard, CodeBoardView, ProjectSummary } from "@octant/contracts";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AgentsModelSettingsContext } from "../providers/agentsModelSettings";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { AwayProposalReviewDialog } from "./AwayProposalReviewDialog";
import { CodeOverview } from "./CodeOverview";
import { CoordinatorProposalCards } from "./CoordinatorProposalCards";
import { reservePlannerAttempt, finishPlannerAttempt } from "./plannerProposalAttempt";
import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import { createPlannerProposalTask, type PlannerProposalReview } from "./plannerProposalCreation";
import type { CheckoutThreadController } from "./useCheckoutThreadController";

describe("CodeOverview", () => {
  it("keeps an unresolved approval blocked after review close and component remount with a fresh pending read", async () => {
    const value = controller();
    const entry = {
      proposal: {
        id: "70000000-0000-4000-8000-000000000021",
        projectId: ids.project,
        plannerThreadId: ids.thread,
        title: "Uncertain task",
        intent: "Only this described task.",
        status: "pending",
        proposedAt: "2026-11-02T00:00:00.000Z",
      },
      proposalVersion: 1,
    } as PlannerProposalReview;
    const executePlannerProposal = vi.fn();
    value.client = {
      ...value.client,
      readPlanner: vi.fn(async () => ({
        designation: {
          kind: "none",
          projectId: ids.project,
          updatedAt: "2026-11-02T00:00:00.000Z",
        },
        designationVersion: 0,
        proposals: [entry],
      })),
      executePlannerProposal,
    } as never;
    const onCreateThread = vi.fn();
    const onOpenThread = vi.fn();
    const element = (
      <CodeOverview
        controller={value}
        onOpenThread={onOpenThread}
        projectId={ids.project as never}
        showQuickStart={false}
        onCreateThread={onCreateThread}
      />
    );
    const rendered = render(element);
    try {
      await screen.findByText("Only this described task.");
      expect(screen.getByRole("button", { name: "Review and approve" })).toBeEnabled();
      await userEvent.click(screen.getByRole("button", { name: "Review and approve" }));
      expect(
        reservePlannerAttempt(entry, "90000000-0000-4000-8000-000000000021" as never).status,
      ).toBe("none");
      await userEvent.keyboard("{Escape}");
      expect(screen.getByRole("button", { name: "Review and approve" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Decline proposal" })).toBeDisabled();
      rendered.unmount();
      render(element);
      await screen.findByText("Only this described task.");
      expect(screen.getByRole("button", { name: "Review and approve" })).toBeDisabled();
      await userEvent.click(screen.getByRole("button", { name: "Inspect submitted thread" }));
      expect(onOpenThread).toHaveBeenCalledWith("90000000-0000-4000-8000-000000000021");
      expect(onCreateThread).not.toHaveBeenCalled();
      expect(executePlannerProposal).not.toHaveBeenCalled();
    } finally {
      finishPlannerAttempt(entry);
    }
  });

  it("keeps a stale proposal refused without retrying and disables decisions while disconnected", async () => {
    const value = controller();
    const executePlannerProposal = vi.fn(async () => ({
      status: "refused",
      reason: "proposal-changed",
      message: "The proposal changed; reload and retry.",
    }));
    value.client = {
      ...value.client,
      readPlanner: vi.fn(async () => ({
        designation: {
          kind: "none",
          projectId: ids.project,
          updatedAt: "2026-11-02T00:00:00.000Z",
        },
        designationVersion: 0,
        proposals: [
          {
            proposal: {
              id: "70000000-0000-4000-8000-000000000003",
              projectId: ids.project,
              plannerThreadId: ids.thread,
              title: "Review parser",
              intent: "Only the described parser fix.",
              status: "pending",
              proposedAt: "2026-11-02T00:00:00.000Z",
            },
            proposalVersion: 2,
          },
        ],
      })),
      executePlannerProposal,
    } as never;
    const onCreateThread = vi.fn();
    const { rerender } = render(
      <CodeOverview
        controller={value}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        showQuickStart={false}
        onCreateThread={onCreateThread}
      />,
    );
    await screen.findByText("Only the described parser fix.");
    fireEvent.click(screen.getByRole("button", { name: "Decline proposal" }));
    expect(await screen.findByText("The proposal changed; reload and retry.")).toBeVisible();
    expect(executePlannerProposal).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Review and approve" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Review and approve" }));
    const review = await screen.findByRole("dialog", { name: "Approve coordinator proposal" });
    expect(review).toBeVisible();
    expect(
      within(review).getByRole("heading", { name: "Review the coordinator's proposal" }),
    ).toBeVisible();
    expect(
      within(review).queryByRole("heading", { name: "What are we building today?" }),
    ).not.toBeInTheDocument();
    expect(within(review).queryByText(/just start typing/)).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
      "Only the described parser fix.",
    );
    expect(
      screen.getByRole("button", { name: "Approve and start described thread" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Choose an available provider and model before approving this thread."),
    ).toBeVisible();
    expect(onCreateThread).not.toHaveBeenCalled();
    rerender(
      <CodeOverview
        controller={{ ...value, status: "disconnected" }}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        showQuickStart={false}
        onCreateThread={onCreateThread}
      />,
    );
    expect(screen.getByRole("button", { name: "Decline proposal", hidden: true })).toBeDisabled();
    expect(executePlannerProposal).toHaveBeenCalledTimes(1);
    const readPlanner = value.client.readPlanner;
    if (readPlanner === undefined) throw new Error("Expected planner fixture");
    const snapshot = await readPlanner(ids.project as never);
    const reconnect = Promise.withResolvers<typeof snapshot>();
    vi.mocked(readPlanner).mockReturnValueOnce(reconnect.promise);
    rerender(
      <CodeOverview
        controller={value}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        showQuickStart={false}
        onCreateThread={onCreateThread}
      />,
    );
    expect(screen.getByRole("button", { name: "Decline proposal", hidden: true })).toBeDisabled();
    reconnect.resolve(snapshot);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Decline proposal", hidden: true })).toBeEnabled(),
    );
  });

  it("lets a person designate a same-Project coordinator to survey the board and decline the exact current proposal", async () => {
    const value = controller();
    const thread = value.bootstrap?.threads[0];
    if (value.bootstrap === undefined || thread === undefined)
      throw new Error("Expected a thread.");
    const conversationId = decodeThreadId("10000000-0000-4000-8000-000000000009");
    value.bootstrap = {
      ...value.bootstrap,
      projectConversationIds: [conversationId],
      threads: [
        { ...thread, id: conversationId, title: "Octant", coordinator: true },
        {
          ...thread,
          id: decodeThreadId("10000000-0000-4000-8000-000000000010"),
          title: "Fix parser",
          coordinatorThreadId: conversationId,
        },
        thread,
      ],
    };
    const proposalId = "70000000-0000-4000-8000-000000000001";
    const executePlanner = vi.fn(async () => ({ status: "designated" }));
    const executePlannerProposal = vi.fn(async () => ({ status: "declined" }));
    value.client = {
      ...value.client,
      readPlanner: vi.fn(async () => ({
        designation: {
          kind: "none",
          projectId: ids.project,
          updatedAt: "2026-11-02T00:00:00.000Z",
        },
        designationVersion: 4,
        proposals: [
          {
            proposal: {
              id: proposalId,
              projectId: ids.project,
              plannerThreadId: ids.thread,
              title: "Describe the next task",
              intent: "Review the parser and fix the stale branch check.",
              status: "pending",
              proposedAt: "2026-11-02T00:00:00.000Z",
            },
            proposalVersion: 3,
          },
        ],
      })),
      executePlanner,
      executePlannerProposal,
    } as never;
    render(
      <CodeOverview
        controller={value}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        showQuickStart={false}
      />,
    );
    // A proposal waits on the person, so its row is open without a press and
    // says how many wait.
    expect(await screen.findByRole("heading", { level: 4, name: "Board survey" })).toBeVisible();
    const row = screen.getByRole("button", { name: "Manage Coordinator and workers" });
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(row).toHaveAccessibleDescription("1 proposal awaits your decision");
    expect(screen.getByRole("combobox", { name: "Thread for board survey" })).toHaveTextContent(
      thread.title,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use this thread" }));
    await waitFor(() =>
      expect(executePlanner).toHaveBeenCalledWith({
        kind: "designate-code-planner-thread",
        projectId: ids.project,
        threadId: ids.thread,
        expectedVersion: 4,
      }),
    );
    expect(screen.getByText("Review the parser and fix the stale branch check.")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Decline proposal" })).toBeEnabled(),
    );
    // A declined row sorts below the waiting ones, so another can stand under the second press.
    fireEvent.click(screen.getByRole("button", { name: "Decline proposal" }), { detail: 2 });
    expect(executePlannerProposal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Decline proposal" }));
    await waitFor(() =>
      expect(executePlannerProposal).toHaveBeenCalledWith({
        kind: "decline-planner-work-proposal",
        proposalId,
        expectedVersion: 3,
      }),
    );
  });

  it("keeps a saved board designation separate from how other coordinators start workers", async () => {
    const value = controller();
    const onOpenThread = vi.fn();
    const executePlanner = vi.fn(async () => ({ status: "undesignated" }));
    value.client = {
      ...value.client,
      executePlanner,
      readPlanner: vi.fn(async () => ({
        designation: {
          kind: "designated",
          projectId: ids.project,
          plannerThreadId: ids.thread,
          designatedAt: "2026-11-02T00:00:00.000Z",
        },
        designationVersion: 1,
        proposals: [],
      })),
    } as never;
    render(
      <CodeOverview
        controller={value}
        onOpenThread={onOpenThread}
        projectId={ids.project as never}
        showQuickStart={false}
      />,
    );

    const row = await screen.findByRole("button", { name: "Manage Coordinator and workers" });
    await waitFor(() =>
      expect(row).toHaveAccessibleDescription(/Board survey · Controller foundation/),
    );
    // Nothing waits, so the row stays shut and its three parts are not drawn.
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("heading", { name: "Board survey" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Starting workers" })).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(await screen.findByRole("heading", { level: 4, name: "Board survey" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 4, name: "Starting workers" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 4, name: "Show workers" })).toBeVisible();
    expect(
      screen.getByText(
        /^The thread you choose here can survey the board, and always asks before it starts a worker\./,
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Starting workers in this Project" }),
    ).toHaveTextContent("Use Settings (Start without asking)");
    fireEvent.click(screen.getByRole("button", { name: "Open coordinator" }));
    expect(onOpenThread).toHaveBeenCalledWith(ids.thread);
    const stop = screen.getByRole("button", {
      name: "Stop using it for the board survey",
    });
    expect(stop).toHaveTextContent("Stop using it");
    fireEvent.click(stop);
    await waitFor(() =>
      expect(executePlanner).toHaveBeenCalledExactlyOnceWith({
        kind: "undesignate-code-planner-thread",
        projectId: ids.project,
        expectedVersion: 1,
      }),
    );
    expect(value.updateSettings).not.toHaveBeenCalled();
  });

  it("says the chosen thread where the Project no longer lists the one that surveys its board", async () => {
    const value = controller();
    value.client = {
      ...value.client,
      readPlanner: vi.fn(async () => ({
        designation: {
          kind: "designated",
          projectId: ids.project,
          plannerThreadId: "10000000-0000-4000-8000-000000000099",
          designatedAt: "2026-11-02T00:00:00.000Z",
        },
        designationVersion: 1,
        proposals: [],
      })),
    } as never;
    render(
      <CodeOverview
        controller={value}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        showQuickStart={false}
      />,
    );

    const row = await screen.findByRole("button", { name: "Manage Coordinator and workers" });
    await waitFor(() =>
      expect(row).toHaveAccessibleDescription("Board survey · The chosen thread · Always proposes"),
    );
    fireEvent.click(row);
    expect(await screen.findByText("The chosen thread")).toBeVisible();
  });

  it("names the row Workers on a host without board surveys", async () => {
    render(
      <CodeOverview
        controller={controller()}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        showQuickStart={false}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Manage Workers" }));
    expect(screen.getByRole("heading", { level: 4, name: "Starting workers" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 4, name: "Show workers" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Board survey" })).not.toBeInTheDocument();
  });

  it("asks for a Builder beside the Project's Automatic worker review, only while none is chosen", async () => {
    const onOpenModelRoles = vi.fn();
    const value = controller();
    const page = (builderSetUp: boolean) => (
      <AgentsModelSettingsContext
        value={{ perThread: false, settings: "thread-model", rolesSetUp: false, builderSetUp }}
      >
        <CodeOverview
          controller={value}
          onOpenModelRoles={onOpenModelRoles}
          onOpenThread={vi.fn()}
          projectId={ids.project as never}
          showQuickStart={false}
        />
      </AgentsModelSettingsContext>
    );
    const { rerender } = render(page(false));
    fireEvent.click(await screen.findByRole("button", { name: "Manage Workers" }));
    const review = screen.getByRole("region", { name: "Automatic worker review" });
    fireEvent.click(within(review).getByRole("button", { name: "Choose a Builder first" }));
    expect(onOpenModelRoles).toHaveBeenCalledOnce();

    rerender(page(true));
    expect(within(review).queryByRole("button", { name: "Choose a Builder first" })).toBeNull();
  });

  it("asks for no Builder where the Project has one of its own, and reads that again with Settings", async () => {
    const builder = { hostId: "host", providerInstanceId: "instance", modelId: "model" };
    const slots = [{ id: "default", candidates: [builder] }];
    const projectRouting = vi.fn();
    projectRouting.mockResolvedValue({ configuration: { slots, jobSlots: [] } });
    const value = controller();
    // A new value each time, as every reading of Settings is.
    const page = () => (
      <AgentsModelSettingsContext
        value={{
          perThread: false,
          settings: "thread-model",
          rolesSetUp: false,
          builderSetUp: false,
        }}
      >
        <CodeOverview
          controller={value}
          onOpenModelRoles={vi.fn()}
          onOpenThread={vi.fn()}
          projectId={ids.project as never}
          projectRolesClient={{ projectRouting }}
          showQuickStart={false}
        />
      </AgentsModelSettingsContext>
    );
    const { rerender } = render(page());
    fireEvent.click(await screen.findByRole("button", { name: "Manage Workers" }));
    const link = () => screen.queryByRole("button", { name: "Choose a Builder first" });
    await waitFor(() => expect(projectRouting).toHaveBeenCalledWith(ids.project));
    await act(async () => undefined);
    expect(link()).toBeNull();

    projectRouting.mockResolvedValue(null);
    rerender(page());
    await waitFor(() => expect(link()).toBeVisible());

    // Unknown is not none: the setting's own words hold the condition alone.
    projectRouting.mockRejectedValue(new Error("Offline"));
    rerender(page());
    await waitFor(() => expect(link()).toBeNull());
  });

  it("keeps the board survey and worker choices in view where the overview is not the Project page", async () => {
    const value = controller();
    value.client = {
      ...value.client,
      readPlanner: vi.fn(async () => ({
        designation: {
          kind: "none",
          projectId: ids.project,
          updatedAt: "2026-11-02T00:00:00.000Z",
        },
        designationVersion: 1,
        proposals: [],
      })),
    } as never;
    render(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );

    expect(await screen.findByRole("heading", { level: 2, name: "Board survey" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Starting workers" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Show workers" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Manage Coordinator and workers" }),
    ).not.toBeInTheDocument();
  });

  it("draws a thread that is still loading as its title alone, and a failed one with its reason", () => {
    const { rerender } = render(
      <CodeOverview
        controller={{ ...controller(), activeView: undefined, status: "loading" }}
        threadId={ids.thread as never}
      />,
    );
    expect(screen.getByRole("heading", { name: "Loading thread" })).toBeVisible();
    expect(document.querySelector('[data-slot="empty-description"]')).toBeNull();

    rerender(
      <CodeOverview
        controller={{ ...controller(), activeView: undefined, status: "conflict-reload" }}
        threadId={ids.thread as never}
      />,
    );
    expect(screen.getByRole("heading", { name: "Reloading thread" })).toBeVisible();
    expect(document.querySelector('[data-slot="empty-description"]')).toBeNull();

    rerender(
      <CodeOverview
        controller={{
          ...controller(),
          activeView: undefined,
          // A failed read leaves Code connected: the controller keeps "ready"
          // for every category but a lost or unavailable service.
          errorCategory: "failed",
          errorMessage: "This thread could not be read.",
          status: "ready",
        }}
        threadId={ids.thread as never}
      />,
    );
    expect(screen.getByRole("heading", { name: "Thread unavailable" })).toBeVisible();
    expect(screen.getByText("This thread could not be read.")).toBeVisible();
  });

  it("shows the thread, checkout, policy and Git facts without a delivery target", () => {
    const onOpenReview = vi.fn();
    const onOpenSurface = vi.fn();
    render(
      <CodeOverview
        controller={controller()}
        onOpenReview={onOpenReview}
        onOpenSurface={onOpenSurface}
        threadId={ids.thread as never}
      />,
    );

    expect(screen.getByRole("heading", { name: "Controller foundation" })).toBeVisible();
    expect(screen.getAllByText("development").length).toBeGreaterThan(0);
    expect(screen.getByText("Ask first")).toBeVisible();
    expect(screen.getByText("Active")).toBeVisible();
    expect(screen.getByText("feature/controller → development")).toBeVisible();
    expect(screen.getByRole("region", { name: "Thread status summary" })).toBeVisible();
    expect(screen.getByText("Local changes open in Review beside this thread.")).toBeVisible();
    expect(screen.getByText("Test summaries load when repository tests run.")).toBeVisible();
    expect(screen.getByText("Approval requests appear when the provider asks.")).toBeVisible();
    expect(screen.getByText("Review checkout changes")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "View changes" }));
    expect(onOpenReview).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(onOpenSurface).toHaveBeenCalledWith("code-terminal");
  });

  it("keeps Plan mode read-only and surfaces waiting state", () => {
    const value = controller();
    value.activeView = {
      ...value.activeView!,
      thread: { ...value.activeView!.thread, executionPolicy: "plan", lifecycle: "waiting" },
    };
    render(<CodeOverview controller={value} threadId={ids.thread as never} />);

    expect(screen.getByText("Plan · read-only")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Waiting");
    expect(screen.queryByRole("button", { name: /Run|Start|Approve/ })).not.toBeInTheDocument();
  });

  it("renders a recoverable disconnected state", () => {
    const retry = vi.fn();
    render(
      <CodeOverview
        controller={{
          ...controller(),
          activeView: undefined,
          errorMessage: "Code transport disconnected.",
          retry,
          status: "disconnected",
        }}
        threadId={ids.thread as never}
      />,
    );

    expect(screen.getByRole("heading", { name: "Connection lost" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("renders each thread once, on one line, with its other facts behind Details", async () => {
    const onOpenThread = vi.fn();
    const onCreateThread = vi.fn();
    const value = controller();
    value.navigation = [
      {
        executionPolicy: "approval-gated",
        lifecycle: "active",
        providerInstanceId: "provider-one" as never,
        projectId: ids.project as never,
        threadId: ids.thread as never,
        title: "Controller foundation",
      },
      {
        executionPolicy: "full-access",
        lifecycle: "active",
        providerInstanceId: "provider-one" as never,
        projectId: "20000000-0000-4000-8000-000000000099" as never,
        threadId: "10000000-0000-4000-8000-000000000099" as never,
        title: "Another Project",
      },
    ];
    const board = boardView([
      boardCard({
        title: "Controller foundation",
        threadId: ids.thread as never,
        projectId: ids.project as never,
        worktree: {
          kind: "available",
          checkoutId: ids.checkout as never,
          path: "/opaque/worktree" as never,
          head: {
            kind: "branch",
            name: "feature/controller" as never,
            oid: "a".repeat(40) as never,
          },
        },
        changedFiles: {
          kind: "observed",
          freshness: "stale",
          changedPathCount: 3,
          stagedCount: 1,
          committedAhead: 2,
          workingTreeClean: false,
          insertions: 12,
          deletions: 3,
        },
        checks: { freshness: "fresh", state: "passing" },
        linkedPullRequest: {
          kind: "linked",
          freshness: "fresh",
          number: 806,
          url: "https://github.com/octocat/octant/pull/806" as never,
          baseRepository: "octocat/octant",
          baseBranch: "development",
          headBranch: "feature/controller",
          state: "open",
          matchesDeliveryBranch: true,
        },
        childAgents: {
          active: 1,
          completed: 2,
          failed: 0,
          unacknowledgedResults: 0,
          latestSummary: "Reviewing the checkout",
        },
        followUp: true,
        lastMeaningfulActivityAt: "2026-08-10T00:00:00.000Z" as never,
      }),
      boardCard({
        title: "Another Project",
        threadId: "10000000-0000-4000-8000-000000000099" as never,
        projectId: "20000000-0000-4000-8000-000000000099" as never,
      }),
    ]);
    value.client = {
      queryBoard: vi.fn(async (query) => {
        expect(query).toEqual({ version: 1, projectIds: [ids.project] });
        return board;
      }),
    } as never;
    const onPinThread = vi.fn();
    render(
      <CodeOverview
        controller={value}
        onPinThread={onPinThread}
        errorMessage="The previous Code creation attempt was refused."
        onCreateThread={onCreateThread}
        onOpenThread={onOpenThread}
        projectId={ids.project as never}
        projectName="Controller Project"
        projectRoot="/opaque/repository"
      />,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Threads" })).toBeVisible());
    // The thread title appears once, on its own row — never repeated by a
    // facet section, because there are no facet sections any more.
    expect(screen.getAllByText("Controller foundation")).toHaveLength(1);
    expect(screen.queryByText("Another Project")).not.toBeInTheDocument();
    // The row is one line: the title, what is new on it, its status and its
    // age in the short form. The date and time wait behind Details.
    expect(screen.getByText("Working")).toBeVisible();
    expect(screen.getByText("Follow-up")).toBeVisible();
    expect(screen.getByText(/^(now|\d+[mhdwy])$/)).toBeVisible();
    const lastActivity = absoluteTimeFormatter.format(new Date("2026-08-10T00:00:00.000Z"));
    expect(screen.getByText(lastActivity)).not.toBeVisible();
    // The branch and the size of the change wait behind Details with the
    // staged and committed-ahead counts.
    expect(screen.getByText("feature/controller")).not.toBeVisible();
    expect(screen.queryByText("+12 −3 · stale")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Details"));
    expect(screen.getByText("feature/controller")).toBeVisible();
    const changes = screen.getByText("Changes").nextElementSibling;
    expect(changes).toBeVisible();
    expect(changes).toHaveTextContent(
      "3 changed files · +12 −3 · 1 staged · 2 committed ahead · stale",
    );
    expect(screen.getByText("+12")).toHaveAttribute("data-diff-kind", "addition");
    expect(screen.getByText("−3")).toHaveAttribute("data-diff-kind", "deletion");
    expect(screen.getByText("Passing")).toBeVisible();
    expect(screen.getByText("#806 · open")).toHaveAttribute("data-forge-state", "open");
    expect(screen.getByText("1 active · 2 completed")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Controller foundation" }).closest("article"),
    ).toHaveTextContent("Ask first");
    expect(screen.getByText("/opaque/worktree")).toBeVisible();
    expect(screen.queryByText("Delivery")).toBeNull();
    expect(screen.queryByText(/Opened pull request ·/)).toBeNull();
    expect(screen.getByText("Reviewing the checkout")).toBeVisible();
    expect(screen.getByRole("region", { name: "Project quick start" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Start a new thread" })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
      "Access: Ask first",
    );
    const message = screen.getByLabelText("First message");
    fireEvent.change(message, { target: { value: "Keep the draft" } });
    expect(message).toHaveValue("Keep the draft");
    // The Project uses the same undoable action as the sidebar.
    fireEvent.click(screen.getByRole("button", { name: "Pin Controller foundation" }));
    expect(onPinThread).toHaveBeenCalledWith(ids.thread, true);
    fireEvent.click(screen.getByRole("button", { name: "Controller foundation" }));
    expect(onOpenThread).toHaveBeenCalledWith(ids.thread);
  });

  it("offers New thread from an empty Project page that has no quick start", async () => {
    const onNewThread = vi.fn();
    const value = {
      ...controller(),
      navigation: [],
      client: { queryBoard: vi.fn(async () => boardView([])) },
    } as unknown as CheckoutThreadController;
    render(
      <CodeOverview
        controller={value}
        onNewThread={onNewThread}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        showQuickStart={false}
      />,
    );

    expect(await screen.findByText("No threads yet.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    expect(onNewThread).toHaveBeenCalledOnce();
  });

  it("lists a thread's branch among its details only when the host reported one", async () => {
    const value = controller();
    value.navigation = [
      navigationThread({ threadId: ids.thread, title: "Controller foundation" }),
      navigationThread({
        threadId: "10000000-0000-4000-8000-000000000002",
        title: "Worktree pending",
      }),
    ];
    value.client = {
      queryBoard: vi.fn(async () =>
        boardView([
          boardCard({
            threadId: ids.thread as never,
            title: "Controller foundation",
            worktree: {
              kind: "available",
              checkoutId: ids.checkout as never,
              path: "/opaque/worktree" as never,
              head: {
                kind: "branch",
                name: "feature/controller" as never,
                oid: "a".repeat(40) as never,
              },
            },
          }),
          boardCard({
            threadId: "10000000-0000-4000-8000-000000000002" as never,
            title: "Worktree pending",
          }),
        ]),
      ),
    } as never;
    const { rerender } = render(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );

    expect(await screen.findByText("feature/controller")).toBeInTheDocument();
    // Exactly one branch: the thread whose worktree the host reported.
    expect(screen.getAllByText("feature/controller")).toHaveLength(1);
    expect(screen.getByText("Worktree pending")).toBeVisible();
    rerender(
      <CodeOverview
        controller={{ ...value, status: "loading" }}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
      />,
    );
    expect(screen.getByText("feature/controller")).toBeInTheDocument();
    expect(screen.queryByText("Loading threads…")).not.toBeInTheDocument();
    rerender(
      <CodeOverview
        controller={{ ...value, status: "loading" }}
        onOpenThread={vi.fn()}
        projectId={"20000000-0000-4000-8000-000000000099" as never}
      />,
    );
    expect(screen.queryByText("feature/controller")).not.toBeInTheDocument();
    expect(screen.getByText("Loading threads…")).toBeVisible();
    rerender(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );
    expect(await screen.findByText("feature/controller")).toBeInTheDocument();
    rerender(
      <CodeOverview
        controller={{ ...value, status: "disconnected" }}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
      />,
    );
    expect(screen.queryByText("feature/controller")).not.toBeInTheDocument();
    expect(screen.getByText("Project overview unavailable")).toBeVisible();
  });

  it("renders no placeholder for a facet the host did not report", async () => {
    const value = controller();
    value.navigation = [navigationThread({ threadId: ids.thread, title: "Controller foundation" })];
    value.client = {
      queryBoard: vi.fn(async () =>
        boardView([boardCard({ threadId: ids.thread as never, title: "Controller foundation" })]),
      ),
    } as never;
    render(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );

    expect(await screen.findByText("Controller foundation")).toBeVisible();
    // Absent facets are absent rows, not sentences about absence.
    expect(screen.queryByText(/Unknown/)).not.toBeInTheDocument();
    expect(screen.queryByText("None reported.")).not.toBeInTheDocument();
    expect(screen.queryByText("No projection is currently reported.")).not.toBeInTheDocument();
    expect(screen.queryByText("Changed files unavailable")).not.toBeInTheDocument();
    expect(screen.queryByText(/no mutation is authorized/)).not.toBeInTheDocument();
    expect(screen.queryByText("No linked pull request reported.")).not.toBeInTheDocument();
    expect(screen.queryByText("feature/controller")).not.toBeInTheDocument();
    expect(screen.queryByText("Changes")).not.toBeInTheDocument();
    expect(screen.queryByText("Checks")).not.toBeInTheDocument();
    expect(screen.queryByText("Pull request")).not.toBeInTheDocument();
    expect(screen.queryByText("Agents")).not.toBeInTheDocument();
  });

  it("distinguishes questions, approvals and dependency waits in the project list and its counts", async () => {
    const value = controller();
    value.navigation = [
      {
        ...navigationThread({ threadId: ids.thread, title: "Controller foundation" }),
        awaitingInput: true,
        awaitingKind: "user-input",
      },
      {
        ...navigationThread({
          threadId: "10000000-0000-4000-8000-000000000002",
          title: "Second thread",
        }),
        awaitingInput: true,
        awaitingKind: "approval",
      },
    ];
    value.client = {
      queryBoard: vi.fn(async () =>
        boardView([
          boardCard({
            threadId: ids.thread as never,
            title: "Controller foundation",
            status: "waiting",
            statusReason: "awaiting-input",
            executing: false,
          }),
          boardCard({
            threadId: "10000000-0000-4000-8000-000000000002" as never,
            title: "Second thread",
            status: "waiting",
            statusReason: "awaiting-input",
            executing: false,
          }),
          boardCard({
            threadId: "10000000-0000-4000-8000-000000000003" as never,
            title: "Ship the parser",
            status: "waiting",
            statusReason: "delivery-waiting",
            executing: false,
          }),
          boardCard({
            threadId: "10000000-0000-4000-8000-000000000004" as never,
            title: "Reconnect session",
            status: "waiting",
            statusReason: "recovering",
            executing: false,
          }),
          boardCard({
            threadId: "10000000-0000-4000-8000-000000000006" as never,
            title: "Check the plan",
            status: "waiting",
            statusReason: "awaiting-input",
            executing: false,
          }),
          boardCard({
            threadId: "10000000-0000-4000-8000-000000000005" as never,
            title: "Restore interrupted run",
            status: "waiting",
            statusReason: "interrupted",
            executing: false,
          }),
          boardCard({
            threadId: "10000000-0000-4000-8000-000000000007" as never,
            title: "Update the dependencies",
            status: "waiting",
            statusReason: "interrupted",
            latestTurnFailed: true,
            executing: false,
          }),
        ]),
      ),
    } as never;
    render(
      <CodeOverview
        controller={value}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        projectRoot="/opaque/repository"
      />,
    );

    expect(await screen.findByText("7 threads · 3 need you · 1 finished")).toBeVisible();
    expect(screen.getByText("Controller foundation").closest("article")).toHaveTextContent(
      "Needs you",
    );
    expect(screen.getByText("Second thread").closest("article")).toHaveTextContent("Needs you");
    expect(screen.getByText("Check the plan").closest("article")).toHaveTextContent("Needs you");
    expect(screen.getByText("Ship the parser").closest("article")).toHaveTextContent("Finished");
    expect(screen.getByText("Reconnect session").closest("article")).toHaveTextContent(
      "Recovering",
    );
    expect(screen.getByText("Restore interrupted run").closest("article")).toHaveTextContent(
      "Interrupted",
    );
    // An archived Project's threads have no sidebar row, and a failed one says Failed there too.
    expect(screen.getByText("Update the dependencies").closest("article")).toHaveTextContent(
      "Failed",
    );
    // The repository is the page's, stated once in its header; the list
    // carries no copy of it and no lecture about what the page may grant.
    expect(screen.queryByText("/opaque/repository")).not.toBeInTheDocument();
    expect(screen.queryByText(/does not grant authority/)).not.toBeInTheDocument();
  });

  it("reads a finished, unread thread as its sidebar row does, not as the board's wait", async () => {
    const value = controller();
    value.navigation = [
      {
        ...navigationThread({ threadId: ids.thread, title: "Controller foundation" }),
        unread: true,
      },
    ];
    value.client = {
      queryBoard: vi.fn(async () =>
        boardView([
          boardCard({
            threadId: ids.thread as never,
            title: "Controller foundation",
            status: "waiting",
            statusReason: "delivery-waiting",
            executing: false,
          }),
        ]),
      ),
    } as never;
    render(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );

    // A finished thread waits for nobody, so it counts as finished alone.
    expect(await screen.findByText("1 thread · 1 finished")).toBeVisible();
    const row = screen.getByText("Controller foundation").closest("article");
    expect(row).toHaveTextContent("Finished");
    expect(row).not.toHaveTextContent("Waiting");
    expect(row).not.toHaveTextContent("New activity");
  });

  it("shows the thread's own age, as its sidebar row does, not the board card's last activity", async () => {
    const value = controller();
    const dayAgo = new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString();
    const minutesAgo = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    value.navigation = [
      {
        ...navigationThread({ threadId: ids.thread, title: "Controller foundation" }),
        updatedAt: dayAgo as never,
      },
    ];
    value.client = {
      queryBoard: vi.fn(async () =>
        boardView([
          boardCard({
            threadId: ids.thread as never,
            title: "Controller foundation",
            lastMeaningfulActivityAt: minutesAgo as never,
          }),
        ]),
      ),
    } as never;
    render(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );

    expect(await screen.findByText("1 thread")).toBeVisible();
    const row = screen.getByText("Controller foundation").closest("article");
    expect(row?.querySelector(".code-project-thread__age")).toHaveTextContent(/^1d$/);
  });

  it("counts finished threads among the rows it shows, not every card the board holds", async () => {
    const value = controller();
    value.navigation = [];
    value.client = {
      queryBoard: vi.fn(async () =>
        boardView(
          Array.from({ length: 26 }, (_, index) =>
            boardCard({
              threadId:
                `10000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}` as never,
              title: `Thread ${index}`,
              status: "waiting",
              statusReason: "delivery-waiting",
              executing: false,
            }),
          ),
        ),
      ),
    } as never;
    render(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );

    // The list is capped at 24 rows; the count describes those rows.
    expect(await screen.findByText("24 threads · 24 finished")).toBeVisible();
  });

  it("leaves the Project conversation out of the Project page's threads", async () => {
    const conversation = "10000000-0000-4000-8000-000000000009";
    const value = controller();
    value.navigation = [
      {
        ...navigationThread({ threadId: conversation, title: "Octant" }),
        projectConversation: true,
      },
      navigationThread({ threadId: ids.thread, title: "Controller foundation" }),
    ];
    value.client = {
      queryBoard: vi.fn(async () =>
        boardView([
          boardCard({ threadId: conversation as never, title: "Octant" }),
          boardCard({ threadId: ids.thread as never, title: "Controller foundation" }),
        ]),
      ),
    } as never;
    render(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );

    // The conversation is reached from the pane's header; listed here it was a
    // row named for the Project itself, counted among its threads.
    expect(await screen.findByText("1 thread")).toBeVisible();
    expect(screen.getByRole("button", { name: "Controller foundation" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Octant" })).not.toBeInTheDocument();
  });

  it("renames a thread from the keyboard without leaving the overview", async () => {
    const value = controller();
    value.navigation = [navigationThread({ threadId: ids.thread, title: "Controller foundation" })];
    value.client = { queryBoard: vi.fn(async () => boardView([])) } as never;
    render(
      <CodeOverview controller={value} onOpenThread={vi.fn()} projectId={ids.project as never} />,
    );

    const title = await screen.findByRole("button", { name: "Controller foundation" });
    fireEvent.keyDown(title, { key: "F2" });
    const field = screen.getByRole("textbox", { name: "Rename thread" });
    fireEvent.change(field, { target: { value: "Renamed foundation" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(value.renameThread).toHaveBeenCalledWith(ids.thread, "Renamed foundation");
  });

  /**
   * The habit is a Project setting, so it needs a reachable control that
   * records it through the journaled Project command — not a per-thread
   * choice that quietly rewrites the Project.
   */
  it("records a new Project workspace habit through the journaled command path", async () => {
    const user = userEvent.setup();
    const onChangeNewThreadWorkspace = vi.fn(async () => true);
    const value = controller();
    value.client = { queryBoard: vi.fn(async () => boardView([])) } as never;
    const { rerender } = render(
      <CodeOverview
        controller={value}
        onChangeNewThreadWorkspace={onChangeNewThreadWorkspace}
        onCreateThread={vi.fn()}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
      />,
    );

    // A Project that never chose reads as the current checkout, and the
    // composer preselects the same habit rather than a second truth.
    const habit = await screen.findByRole("combobox", { name: "New threads start in" });
    expect(habit).toHaveTextContent("This Project's current checkout");
    expect(screen.getByRole("button", { name: /^Where this thread works/ })).not.toHaveTextContent(
      "New worktree",
    );

    await chooseSelectFieldOption(user, habit, "A managed worktree Octant creates");
    await waitFor(() =>
      expect(onChangeNewThreadWorkspace).toHaveBeenCalledWith(ids.project, "managed-worktree"),
    );
    // The control never moves ahead of the server: it still reads the old
    // projection until the accepted change comes back.
    expect(habit).toHaveTextContent("This Project's current checkout");

    rerender(
      <CodeOverview
        controller={value}
        newThreadWorkspace="managed-worktree"
        onChangeNewThreadWorkspace={onChangeNewThreadWorkspace}
        onCreateThread={vi.fn()}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
      />,
    );
    expect(screen.getByRole("combobox", { name: "New threads start in" })).toHaveTextContent(
      "A managed worktree Octant creates",
    );
    expect(screen.getByRole("button", { name: /^Where this thread works/ })).toHaveTextContent(
      "New worktree",
    );
  });

  it("does not tell the person to start a thread below when quick start is hidden", async () => {
    render(
      <CodeOverview
        controller={controller()}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
        showQuickStart={false}
      />,
    );

    expect(await screen.findByText("No threads yet.")).toBeVisible();
    expect(screen.queryByText("No threads yet. Start one below.")).not.toBeInTheDocument();
  });

  it("keeps quick-start creation read-only until the ordinary callback is supplied", async () => {
    const value = controller();
    value.client = {
      queryBoard: vi.fn(async () => boardView([])),
    } as never;
    render(
      <CodeOverview controller={value} projectId={ids.project as never} onOpenThread={vi.fn()} />,
    );

    expect(
      await screen.findByText("Starting a thread here needs a connection to this computer."),
    ).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "First message" })).not.toBeInTheDocument();
  });

  it("labels a disconnected Code host without presenting mutation affordances", async () => {
    const value = controller();
    value.status = "disconnected";
    value.errorMessage = "Code transport disconnected.";
    value.client = { queryBoard: vi.fn() } as never;
    render(
      <CodeOverview controller={value} projectId={ids.project as never} onOpenThread={vi.fn()} />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Code transport disconnected.");
    expect(screen.getByText("Project overview unavailable")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "First message" })).not.toBeInTheDocument();
  });
});

describe("CoordinatorProposalCards", () => {
  const otherCoordinator = "10000000-0000-4000-8000-000000000009";
  function proposal(
    id: string,
    overrides: Record<string, unknown>,
  ): { readonly proposal: Record<string, unknown>; readonly proposalVersion: number } {
    return {
      proposal: {
        id: `70000000-0000-4000-8000-0000000001${id}`,
        projectId: ids.project,
        plannerThreadId: ids.thread,
        fromCoordinator: true,
        title: `Worker ${id}`,
        intent: `Intent of worker ${id}.`,
        status: "pending",
        proposedAt: "2026-11-10T00:00:00.000Z",
        ...overrides,
      },
      proposalVersion: 2,
    };
  }

  function coordinatorController(
    proposals: ReadonlyArray<ReturnType<typeof proposal>>,
  ): CheckoutThreadController & { readonly decline: ReturnType<typeof vi.fn> } {
    const value = controller();
    const decline = vi.fn(async () => ({ status: "declined" }));
    value.client = {
      ...value.client,
      readPlanner: vi.fn(async () => ({
        designation: { kind: "none", projectId: ids.project, updatedAt: "2026-11-10T00:00:00Z" },
        designationVersion: 0,
        proposals,
      })),
      executePlannerProposal: decline,
    } as never;
    return Object.assign(value, { decline });
  }

  it("shows only this coordinator's pending proposed workers and declines the exact current one", async () => {
    const value = coordinatorController([
      proposal("01", {}),
      proposal("02", { plannerThreadId: otherCoordinator }),
      proposal("03", { fromCoordinator: undefined }),
      proposal("04", {
        status: "declined",
        resolvedAt: "2026-11-10T00:00:00.000Z",
      }),
    ]);
    render(
      <CoordinatorProposalCards
        controller={value}
        coordinatorThreadId={ids.thread as never}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
      />,
    );
    const card = await screen.findByRole("group", { name: "Proposed worker: Worker 01" });
    expect(within(card).getByText("Intent of worker 01.")).toBeVisible();
    expect(screen.queryByText("Worker 02")).toBeNull();
    expect(screen.queryByText("Worker 03")).toBeNull();
    expect(screen.queryByText("Worker 04")).toBeNull();
    await waitFor(() =>
      expect(within(card).getByRole("button", { name: "Decline" })).toBeEnabled(),
    );
    fireEvent.click(within(card).getByRole("button", { name: "Decline" }));
    await waitFor(() =>
      expect(value.decline).toHaveBeenCalledWith({
        kind: "decline-planner-work-proposal",
        proposalId: "70000000-0000-4000-8000-000000000101",
        expectedVersion: 2,
      }),
    );
  });

  it("shows the role, model and why of a proposal chosen from the roles, and offers Use Builder instead", async () => {
    const value = coordinatorController([
      proposal("01", {
        workerOptions: {
          executionPolicy: "approval-gated",
          providerInstanceId: "60000000-0000-4000-8000-000000000001",
          modelId: "opus",
          modelName: "Opus 5.5",
          choice: { role: "deep", rank: "main", why: "a race across two services" },
        },
      }),
      proposal("02", {
        workerOptions: {
          executionPolicy: "approval-gated",
          modelId: "sonnet",
          modelName: "Sonnet 5.5",
          providerInstanceId: "60000000-0000-4000-8000-000000000001",
          choice: { role: "default", rank: "main" },
        },
      }),
    ]);
    render(
      <CoordinatorProposalCards
        controller={value}
        coordinatorThreadId={ids.thread as never}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
      />,
    );
    const card = await screen.findByRole("group", { name: "Proposed worker: Worker 01" });
    expect(
      within(card).getByText("Hard problems · Opus 5.5 · a race across two services"),
    ).toBeVisible();
    // Declining is the way out, first; Use Builder instead is a further
    // choice in the quiet fill; reviewing to approve proceeds, last and solid.
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => [button.textContent, button.getAttribute("data-variant")]),
    ).toEqual([
      ["Decline", "ghost"],
      ["Use Builder instead", "secondary"],
      ["Review and approve", "solid"],
    ]);
    const builder = within(card).getByRole("button", { name: "Use Builder instead" });
    await waitFor(() => expect(builder).toBeEnabled());
    fireEvent.click(builder);
    await waitFor(() =>
      expect(value.decline).toHaveBeenCalledWith({
        kind: "use-builder-for-planner-work-proposal",
        proposalId: "70000000-0000-4000-8000-000000000101",
        expectedVersion: 2,
      }),
    );
    const builderCard = screen.getByRole("group", { name: "Proposed worker: Worker 02" });
    expect(within(builderCard).getByText("Builder · Sonnet 5.5")).toBeVisible();
    expect(within(builderCard).queryByRole("button", { name: "Use Builder instead" })).toBeNull();
  });

  it("draws the same card for a proposal that carries a review flow as for one that carries none", async () => {
    const workerOptions = {
      executionPolicy: "approval-gated",
      providerInstanceId: "60000000-0000-4000-8000-000000000001",
      modelId: "opus",
      modelName: "Opus 5.5",
      choice: { role: "deep", rank: "main" },
    };
    const drawn = async (options: object) => {
      const rendered = render(
        <CoordinatorProposalCards
          controller={coordinatorController([proposal("01", { workerOptions: options })])}
          coordinatorThreadId={ids.thread as never}
          onOpenThread={vi.fn()}
          projectId={ids.project as never}
        />,
      );
      const card = await screen.findByRole("group", { name: "Proposed worker: Worker 01" });
      await waitFor(() =>
        expect(within(card).getByRole("button", { name: "Decline" })).toBeEnabled(),
      );
      // Generated ids differ between two renders; nothing else may.
      const markup = card.outerHTML.replace(/(id|aria-[a-z]+|for)="[^"]*"/g, "$1");
      rendered.unmount();
      return markup;
    };
    const plain = await drawn(workerOptions);
    const withFlow = await drawn({ ...workerOptions, flow: "Security" });
    expect(withFlow).toBe(plain);
    expect(withFlow).not.toContain("Security");
    expect(withFlow).toContain("Hard problems · Opus 5.5");
  });

  it("opens the ordinary creation review with the proposed worker's intent fixed", async () => {
    const onCreateThread = vi.fn();
    render(
      <CoordinatorProposalCards
        controller={coordinatorController([proposal("01", {})])}
        coordinatorThreadId={ids.thread as never}
        onCreateThread={onCreateThread}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
      />,
    );
    const approve = await screen.findByRole("button", { name: "Review and approve" });
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    const review = await screen.findByRole("dialog", { name: "Approve coordinator proposal" });
    expect(
      within(review).getByRole("heading", { name: "Review the proposed worker" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
      "Intent of worker 01.",
    );
    expect(
      screen.getByRole("button", { name: "Approve and start described thread" }),
    ).toBeDisabled();
    expect(onCreateThread).not.toHaveBeenCalled();
  });

  it("preselects the requested provider and model and offers no mode above the requested level", async () => {
    const providerId = "60000000-0000-4000-8000-000000000009";
    const onSelectProvider = vi.fn();
    const providerGroups = [
      {
        driverLabel: "Local",
        endpointHost: "local",
        executionHost: "local",
        instance: { id: providerId, displayName: "Requested provider" },
        readiness: "ready",
        sections: [{ label: "Models", models: [{ model: { id: "model-b", displayName: "B" } }] }],
      },
    ] as never;
    render(
      <CoordinatorProposalCards
        controller={coordinatorController([
          proposal("01", {
            workerOptions: {
              providerInstanceId: providerId,
              modelId: "model-b",
              executionPolicy: "approval-gated",
            },
          }),
        ])}
        coordinatorThreadId={ids.thread as never}
        onCreateThread={vi.fn()}
        onOpenThread={vi.fn()}
        onSelectProvider={onSelectProvider}
        projectId={ids.project as never}
        providerGroups={providerGroups}
      />,
    );
    const approve = await screen.findByRole("button", { name: "Review and approve" });
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    const review = await screen.findByRole("dialog", { name: "Approve coordinator proposal" });
    expect(
      within(review).getByText(
        "The coordinator asked for this worker on model-b at Ask first or lower.",
      ),
    ).toBeVisible();
    await waitFor(() =>
      expect(onSelectProvider).toHaveBeenCalledWith({
        providerInstanceId: providerId,
        modelId: "model-b",
      }),
    );
    expect(onSelectProvider).toHaveBeenCalledTimes(1);
    const mode = within(review).getByRole("button", { name: /^Access:/ });
    expect(mode).toHaveAccessibleName("Access: Ask first");
    await userEvent.click(mode);
    const choices = (await screen.findAllByRole("menuitemradio")).map((item) => item.textContent);
    expect(choices.some((text) => text?.startsWith("Ask first"))).toBe(true);
    expect(choices.some((text) => text?.startsWith("Accept edits"))).toBe(false);
    expect(choices.some((text) => text?.startsWith("Full access"))).toBe(false);
  });

  it("starts a proposal that asks for no level at its Project's access", async () => {
    render(
      <CoordinatorProposalCards
        controller={coordinatorController([proposal("01", {})])}
        coordinatorThreadId={ids.thread as never}
        onCreateThread={vi.fn()}
        onOpenThread={vi.fn()}
        projectAccess={{ defaultPermissionMode: "plan" }}
        projectId={ids.project as never}
      />,
    );
    const approve = await screen.findByRole("button", { name: "Review and approve" });
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    const review = await screen.findByRole("dialog", { name: "Approve coordinator proposal" });
    expect(within(review).getByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
      "Access: Plan",
    );
  });

  it("leaves the window's selection alone when the requested model is not selectable here", async () => {
    const onSelectProvider = vi.fn();
    render(
      <CoordinatorProposalCards
        controller={coordinatorController([
          proposal("01", {
            workerOptions: {
              providerInstanceId: "60000000-0000-4000-8000-00000000dead",
              modelId: "gone",
              executionPolicy: "full-access",
            },
          }),
        ])}
        coordinatorThreadId={ids.thread as never}
        onCreateThread={vi.fn()}
        onOpenThread={vi.fn()}
        onSelectProvider={onSelectProvider}
        projectId={ids.project as never}
      />,
    );
    const approve = await screen.findByRole("button", { name: "Review and approve" });
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    await screen.findByRole("dialog", { name: "Approve coordinator proposal" });
    expect(onSelectProvider).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
      "Access: Full access",
    );
  });

  describe("for work in another Project", () => {
    const awayId = "20000000-0000-4000-8000-000000000002";
    /** The host always names a model together with its provider. */
    const awayModel = {
      providerInstanceId: "30000000-0000-4000-8000-0000000000b1",
      modelId: "model-b",
      modelName: "Model B",
    };
    const projects = [
      { id: awayId, name: "Website", type: "code", lifecycle: "active" },
    ] as unknown as ReadonlyArray<ProjectSummary>;
    const away = (
      overrides: Record<string, unknown> = {},
      extra: Record<string, unknown> = {},
    ) => ({
      ...proposal("01", {
        projectId: awayId,
        workerOptions: {
          executionPolicy: "approval-gated",
          ...awayModel,
          branchBase: "trunk",
          destinationFolder: "/repos/website/docs",
        },
        ...overrides,
      }),
      ...extra,
    });
    /** A host that confirms the approval and says who sends the first message. */
    const approving = (firstMessage: "sent" | "not-sent", entry = away()) => {
      const value = coordinatorController([entry]);
      const execute = vi.fn(async () => ({ kind: "worktree-branch-names-listed", names: [] }));
      const executePlannerProposal = vi.fn(
        async (command: { readonly creation?: { readonly threadId: string } }) => ({
          status: "confirmed",
          proposal: entry.proposal,
          creation: {
            kind: "managed-thread-created",
            thread: {
              ...value.bootstrap?.threads[0],
              id: command.creation?.threadId,
              projectId: awayId,
              title: "Worker 01",
            },
          },
          firstMessage,
        }),
      );
      const putEvidence = vi.fn(async () => ({
        contentId: "60000000-0000-4000-8000-000000000001",
        digest: "b".repeat(64),
        byteLength: 12,
      }));
      const executeOperation = vi.fn(async () => ({
        kind: "provider-turn-state",
        state: "running",
      }));
      value.client = {
        ...value.client,
        execute,
        executePlannerProposal,
        putEvidence,
        executeOperation,
      } as never;
      return { value, execute, executePlannerProposal, putEvidence, executeOperation };
    };
    const cards = (value: CheckoutThreadController, extra: Record<string, unknown> = {}) =>
      render(
        <CoordinatorProposalCards
          controller={value}
          coordinatorThreadId={ids.thread as never}
          onOpenThread={vi.fn()}
          projectId={ids.project as never}
          projectName="Octant"
          projects={projects}
          {...extra}
        />,
      );
    const overview = (value: CheckoutThreadController) =>
      render(
        <CodeOverview
          controller={value}
          onOpenThread={vi.fn()}
          projectId={ids.project as never}
          projectName="Octant"
          projects={projects}
          showQuickStart={false}
        />,
      );

    it("shows the coordinator's model when the proposal names none it can start on", async () => {
      const h = approving(
        "sent",
        away({
          workerOptions: {
            executionPolicy: "approval-gated",
            modelId: "model-b",
            modelName: "Model B",
          },
        }),
      );
      cards(h.value);
      const review = await screen.findByRole("button", { name: "Review and approve" });
      await waitFor(() => expect(review).toBeEnabled());
      fireEvent.click(review);
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("Model: Model A");
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve and start" }));
      expect(await screen.findByText("1 started.")).toBeInTheDocument();
      expect(h.executePlannerProposal).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ creation: expect.objectContaining({ modelId: "model-a" }) }),
      );
    });

    it.each([
      ["sends no first message when the host sent it", "the card", "sent", 0],
      ["sends one when the host did not", "the card", "not-sent", 1],
      ["sends no first message when the host sent it", "the overview", "sent", 0],
      ["sends one when the host did not", "the overview", "not-sent", 1],
    ] as const)(
      "%s, approved in the review from %s, and prepares no checkout there",
      async (_name, from, firstMessage, sends) => {
        const h = approving(firstMessage);
        if (from === "the card") cards(h.value);
        else overview(h.value);
        const review = await screen.findByRole("button", { name: "Review and approve" });
        await waitFor(() => expect(review).toBeEnabled());
        fireEvent.click(review);
        const dialog = await screen.findByRole("dialog");
        expect(dialog).toHaveTextContent(
          "Project: Website · Folder: /repos/website/docs · Base: trunk · Model: Model B",
        );
        expect(dialog).toHaveTextContent("Intent of worker 01.");
        expect(h.executePlannerProposal).not.toHaveBeenCalled();
        fireEvent.click(within(dialog).getByRole("button", { name: "Approve and start" }));
        expect(await screen.findByText("1 started.")).toBeInTheDocument();
        expect(h.executePlannerProposal).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            kind: "confirm-planner-work-proposal",
            expectedVersion: 2,
            creation: expect.objectContaining({
              projectId: awayId,
              providerInstanceId: awayModel.providerInstanceId,
              modelId: awayModel.modelId,
            }),
          }),
        );
        expect(h.putEvidence).toHaveBeenCalledTimes(sends);
        expect(h.executeOperation).toHaveBeenCalledTimes(sends);
        expect(h.execute).not.toHaveBeenCalledWith(
          expect.objectContaining({ kind: "prepare-code-project-checkout" }),
        );
      },
    );

    it.each([
      ["the card", 403, "1 remaining: This window can't decide here."],
      ["the overview", 403, "1 remaining: This window can't decide here."],
      ["the card", 500, /^The decision reply was lost\./u],
    ] as const)(
      "says the host's reason from %s after a %i, and lets the person decide again",
      async (from, status, said) => {
        const h = approving("sent");
        h.executePlannerProposal.mockRejectedValue(
          new CheckoutThreadClientFailure(
            { category: "unauthorized", message: "This window can't decide here." },
            status,
          ),
        );
        if (from === "the card") cards(h.value);
        else overview(h.value);
        const review = await screen.findByRole("button", { name: "Review and approve" });
        await waitFor(() => expect(review).toBeEnabled());
        fireEvent.click(review);
        const dialog = await screen.findByRole("dialog");
        fireEvent.click(within(dialog).getByRole("button", { name: "Approve and start" }));
        expect(await screen.findByText(said)).toBeInTheDocument();
        if (status === 403)
          await waitFor(() =>
            expect(screen.getByRole("button", { name: /^Decline( proposal)?$/u })).toBeEnabled(),
          );
      },
    );

    it.each(
      (["the card", "the overview"] as const).flatMap((from) => [
        [from, "a 403", 403, "This window can't decide here."] as const,
        [from, "a 500", 500, /^The decision reply was lost\./u] as const,
        [from, "a timeout", "timeout", /^The decision reply was lost\./u] as const,
      ]),
    )(
      "says what the host's answer to Decline from %s means after %s",
      async (from, _n, status, said) => {
        const h = approving("sent");
        h.executePlannerProposal.mockRejectedValue(
          status === "timeout"
            ? new DOMException("The operation timed out.", "TimeoutError")
            : new CheckoutThreadClientFailure(
                { category: "unauthorized", message: "This window can't decide here." },
                status,
              ),
        );
        if (from === "the card") cards(h.value);
        else overview(h.value);
        const decline = await screen.findByRole("button", { name: /^Decline( proposal)?$/u });
        await waitFor(() => expect(decline).toBeEnabled());
        fireEvent.click(decline);
        expect(await screen.findByText(said)).toBeVisible();
        await waitFor(() => expect(decline).toBeEnabled());
        expect(screen.getByRole("button", { name: "Review and approve" })).toBeEnabled();
        expect(h.executePlannerProposal).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ kind: "decline-planner-work-proposal" }),
        );
      },
    );

    it("keeps an approval back once its answer timed out, since a worker may exist", async () => {
      const h = approving("sent");
      h.executePlannerProposal.mockRejectedValue(
        new DOMException("The operation timed out.", "TimeoutError"),
      );
      cards(h.value);
      const review = await screen.findByRole("button", { name: "Review and approve" });
      await waitFor(() => expect(review).toBeEnabled());
      fireEvent.click(review);
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve and start" }));
      expect(await screen.findByText(/^The decision reply was lost\./u)).toBeVisible();
      expect(h.executePlannerProposal).toHaveBeenCalledOnce();
    });

    it("names a model the way the model picker does when the proposal has only its id", async () => {
      const h = approving(
        "sent",
        away({
          workerOptions: { executionPolicy: "approval-gated", ...awayModel, modelName: undefined },
        }),
      );
      const providerGroups = [
        {
          instance: { id: awayModel.providerInstanceId, displayName: "Provider" },
          sections: [
            { models: [{ model: { id: awayModel.modelId, displayName: "Builder Large" } }] },
          ],
        },
      ];
      cards(h.value, { providerGroups });
      const review = await screen.findByRole("button", { name: "Review and approve" });
      await waitFor(() => expect(review).toBeEnabled());
      fireEvent.click(review);
      expect(await screen.findByRole("dialog")).toHaveTextContent("Model: Builder Large");
    });

    it("unlocks a card at home once the host turned its approval away", async () => {
      const entry = proposal("01", {});
      const value = coordinatorController([entry]);
      let asked = 0;
      const attempt = async (status: number) => {
        const { bootstrap } = value;
        const thread = {
          ...bootstrap?.threads[0],
          id: otherCoordinator,
          projectId: entry.proposal.projectId,
        };
        await createPlannerProposalTask(
          {
            executePlannerProposal: async () => {
              asked += 1;
              throw new CheckoutThreadClientFailure(
                { category: "unauthorized", message: "Not here." },
                status,
              );
            },
            thread: async () => {
              throw new Error("No such thread.");
            },
          },
          entry as unknown as PlannerProposalReview,
          { kind: THREAD_COMMAND.checkout.create, thread } as never,
        );
        const drawn = cards(value, { onCreateThread: vi.fn() });
        const review = await screen.findByRole("button", { name: "Review and approve" });
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Decline" }).hasAttribute("disabled")).toBe(
            status !== 403,
          ),
        );
        expect(review.hasAttribute("disabled")).toBe(status !== 403);
        drawn.unmount();
      };
      await attempt(403);
      await attempt(500);
      expect(asked).toBe(2);
      sessionStorage.clear();
    });

    it("reviews work the host places as proposed, also from its own Project's list", async () => {
      const entry = away({ projectId: ids.project }, { placedByHost: true });
      const h = approving("sent", entry);
      overview(h.value);
      const review = await screen.findByRole("button", { name: "Review and approve" });
      // The ordinary creation review needs a window that can create; this does not.
      await waitFor(() => expect(review).toBeEnabled());
      fireEvent.click(review);
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("Project: Octant");
      expect(dialog).toHaveTextContent("Base: trunk");
      expect(within(dialog).queryByRole("textbox")).toBeNull();
      expect(within(dialog).getByRole("button", { name: "Approve and start" })).toBeEnabled();
    });

    it("takes a held proposal off hold from the Project overview", async () => {
      const value = coordinatorController([
        away({ held: { heldAt: "2026-11-10T00:00:00.000Z", reason: "The disk is full." } }),
      ]);
      value.decline.mockResolvedValue({ status: "updated", proposal: away().proposal } as never);
      overview(value);
      const resume = await screen.findByRole("button", { name: "Resume" });
      expect(
        screen.getByText("On hold. The disk is full. Resume it before you approve it."),
      ).toBeVisible();
      await waitFor(() => expect(resume).toBeEnabled());
      fireEvent.click(resume);
      await waitFor(() =>
        expect(value.decline).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ kind: "resume-planner-work-proposal", expectedVersion: 2 }),
        ),
      );
      expect(await screen.findByText("Resumed Worker 01.")).toBeVisible();
    });

    it("says why the review can't approve while the window waits", () => {
      const reviewed = away() as unknown as PlannerProposalReview;
      render(
        <AwayProposalReviewDialog
          coordinator={controller().bootstrap?.threads[0]}
          entry={reviewed}
          heading="Review the proposed worker"
          onApprove={vi.fn()}
          onClose={vi.fn()}
          projectName="Website"
          reviewed={reviewed}
          unresolved={false}
          waitingFor="Another decision is being recorded. Wait for it to finish."
        />,
      );
      const approve = screen.getByRole("button", { name: "Approve and start" });
      expect(approve).toBeDisabled();
      expect(approve).toHaveAccessibleDescription(
        "Another decision is being recorded. Wait for it to finish.",
      );
    });

    it("keeps the approval back when the proposal changed after the person opened it", () => {
      const reviewed = away() as unknown as PlannerProposalReview;
      const onApprove = vi.fn();
      const dialog = (entry: PlannerProposalReview | undefined) => (
        <AwayProposalReviewDialog
          coordinator={controller().bootstrap?.threads[0]}
          waitingFor={undefined}
          entry={entry}
          heading="Review the proposed worker"
          onApprove={onApprove}
          onClose={vi.fn()}
          projectName="Website"
          reviewed={reviewed}
          unresolved={false}
        />
      );
      const { rerender } = render(dialog(reviewed));
      const approve = () => screen.getByRole("button", { name: "Approve and start" });
      expect(approve()).toBeEnabled();
      for (const now of [{ ...reviewed, proposalVersion: 3 as never }, undefined]) {
        rerender(dialog(now));
        expect(approve()).toBeDisabled();
        expect(approve()).toHaveAccessibleDescription(
          "The proposal changed. Close this and open it again.",
        );
      }
      expect(onApprove).not.toHaveBeenCalled();
    });

    const ended = {
      approvalBlocked: "The thread that proposed this is no longer a coordinator.",
    };
    const endedWords =
      "The thread that proposed this is no longer a coordinator. It can't be approved now, only declined.";

    it("keeps what a stopped coordinator left, to decline, with the reason", async () => {
      const value = coordinatorController([away({}, ended)]);
      const readCoordinatorGraph = vi.fn(async () => undefined);
      value.client = { ...value.client, readCoordinatorGraph } as never;
      cards(value, { coordinates: false });
      const card = await screen.findByRole("group", { name: "Proposed worker: Worker 01" });
      expect(within(card).getByText(endedWords)).toBeVisible();
      expect(within(card).getByText(/Works in Website/u)).toBeVisible();
      expect(within(card).queryByRole("button", { name: "Review and approve" })).toBeNull();
      expect(screen.queryByRole("region", { name: /Delegation preview/iu })).toBeNull();
      expect(readCoordinatorGraph).not.toHaveBeenCalled();
      const decline = within(card).getByRole("button", { name: "Decline" });
      await waitFor(() => expect(decline).toBeEnabled());
      fireEvent.click(decline);
      await waitFor(() => expect(value.decline).toHaveBeenCalledTimes(1));
    });

    it("offers only Decline on a stopped coordinator's cards from the first paint", async () => {
      cards(
        coordinatorController([
          away({
            held: { heldAt: "2026-11-10T00:00:00.000Z" },
            workerOptions: {
              executionPolicy: "approval-gated",
              choice: { role: "hard", rank: "first" },
            },
          }),
        ]),
        { coordinates: false },
      );
      const card = await screen.findByRole("group", { name: "Proposed worker: Worker 01" });
      expect(
        within(card)
          .getAllByRole("button")
          .map(({ textContent }) => textContent),
      ).toEqual(["Decline"]);
      expect(card).toHaveTextContent(
        "This thread is no longer a coordinator. The worker can't be approved now, only declined.",
      );
    });

    it("lets the person take a held proposal off hold from its card", async () => {
      const value = coordinatorController([
        away({ held: { heldAt: "2026-11-10T00:00:00.000Z", reason: "The disk is full." } }),
      ]);
      value.decline.mockResolvedValue({ status: "updated", proposal: away().proposal } as never);
      cards(value);
      const card = await screen.findByRole("group", { name: "Proposed worker: Worker 01" });
      expect(card).toHaveTextContent("On hold. The disk is full. Resume it before you approve it.");
      expect(within(card).getByRole("button", { name: "Review and approve" })).toBeDisabled();
      const resume = within(card).getByRole("button", { name: "Resume" });
      await waitFor(() => expect(resume).toBeEnabled());
      fireEvent.click(resume);
      await waitFor(() =>
        expect(value.decline).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ kind: "resume-planner-work-proposal", expectedVersion: 2 }),
        ),
      );
    });

    it("lists what a coordinator left in the Project overview, held and queued, with Decline", async () => {
      const queued = proposal("02", {
        projectId: awayId,
        status: "queued",
        stagedStartId: "80000000-0000-4000-8000-000000000001",
        waitingFor: [],
      });
      const value = coordinatorController([away({}, ended), queued]);
      // The coordinator is archived, so this window lists no such thread.
      if (value.bootstrap !== undefined) value.bootstrap = { ...value.bootstrap, threads: [] };
      overview(value);
      const left = (await screen.findByRole("heading", { name: "Worker 01" })).closest("li");
      if (left === null) throw new Error("Expected the row.");
      expect(within(left).getByText(endedWords)).toBeVisible();
      expect(within(left).getByRole("button", { name: "Review and approve" })).toBeDisabled();
      const waiting = screen.getByRole("heading", { name: "Worker 02" }).closest("li");
      if (waiting === null) throw new Error("Expected the row.");
      expect(within(waiting).getByText(/Works in Website/u)).toBeVisible();
      expect(within(waiting).queryByRole("button", { name: "Review and approve" })).toBeNull();
      for (const row of [left, waiting]) {
        const decline = within(row).getByRole("button", { name: "Decline proposal" });
        await waitFor(() => expect(decline).toBeEnabled());
        value.decline.mockClear();
        fireEvent.click(decline);
        await waitFor(() => expect(value.decline).toHaveBeenCalledTimes(1));
      }
    });
  });

  it("shows nothing on a coordinator with no proposal waiting", async () => {
    const value = coordinatorController([proposal("02", { plannerThreadId: otherCoordinator })]);
    const { container } = render(
      <CoordinatorProposalCards
        controller={value}
        coordinatorThreadId={ids.thread as never}
        onOpenThread={vi.fn()}
        projectId={ids.project as never}
      />,
    );
    await waitFor(() => expect(value.client.readPlanner).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("gives the composer the keyboard and says it once when the last proposal is answered", async () => {
    let proposals = [proposal("01", {})];
    const value = coordinatorController([]);
    value.client = {
      ...value.client,
      readPlanner: vi.fn(async () => ({
        designation: { kind: "none", projectId: ids.project, updatedAt: "2026-11-10T00:00:00Z" },
        designationVersion: 0,
        proposals,
      })),
      executePlannerProposal: vi.fn(async () => {
        proposals = [];
        return { status: "declined" };
      }),
    } as never;
    const cards = (controller: CheckoutThreadController) => (
      <div>
        <div className="ask-stack">
          <CoordinatorProposalCards
            controller={controller}
            coordinatorThreadId={ids.thread as never}
            onOpenThread={vi.fn()}
            projectId={ids.project as never}
          />
        </div>
        <div className="composer-frame">
          <textarea aria-label="Message" />
        </div>
      </div>
    );
    const view = render(cards(value));
    const decline = await screen.findByRole("button", { name: "Decline" });
    await waitFor(() => expect(decline).toBeEnabled());
    await userEvent.click(decline);
    await waitFor(() => expect(decline).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Decision recorded.");
    expect(screen.getByRole("status")).toHaveClass("visually-hidden");

    // The next proposal has no decision yet, so nothing says that it has.
    proposals = [proposal("02", {})];
    view.rerender(cards({ ...value, status: "loading" }));
    view.rerender(cards({ ...value }));
    expect(
      await screen.findByRole("group", { name: "Proposed worker: Worker 02" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Decision recorded.")).toBeNull();
  });

  it("surfaces created workers whose batch-approved first turns did not start after proposals refresh away", async () => {
    const onOpenThread = vi.fn();
    let pendingProposals: ReadonlyArray<ReturnType<typeof proposal>> = [
      proposal("01", {}),
      proposal("02", {}),
    ];
    let turnAttempt = 0;
    const createdIds: string[] = [];
    const value = controller();
    const coordinatorThread = value.activeView!.thread;
    value.bootstrap = {
      ...value.bootstrap!,
      threads: [coordinatorThread],
    };
    value.client = {
      ...value.client,
      readPlanner: vi.fn(async () => ({
        designation: { kind: "none", projectId: ids.project, updatedAt: "2026-11-10T00:00:00Z" },
        designationVersion: 0,
        proposals: pendingProposals,
      })),
      execute: vi.fn(async (command: { readonly kind: string; readonly projectId?: string }) => {
        if (command.kind === "prepare-code-project-checkout") {
          return {
            kind: "checkout-prepared",
            projectId: command.projectId ?? ids.project,
            bindingRevisionId: coordinatorThread.bindingRevisionId,
            branches: ["development"],
          };
        }
        return { kind: "branches-listed", branches: ["development"] };
      }),
      executePlannerProposal: vi.fn(
        async (command: {
          readonly kind: string;
          readonly proposalId?: string;
          readonly creation?: { readonly threadId: string; readonly title: string };
        }) => {
          if (command.kind === "confirm-planner-work-proposal" && command.creation !== undefined) {
            createdIds.push(command.creation.threadId);
            pendingProposals = pendingProposals.filter(
              (entry) => String(entry.proposal.id) !== String(command.proposalId),
            );
            return {
              status: "confirmed",
              creation: {
                kind: "managed-thread-created",
                thread: {
                  ...coordinatorThread,
                  id: command.creation.threadId,
                  title: command.creation.title,
                  coordinatorThreadId: ids.thread,
                },
              },
            };
          }
          return { status: "declined" };
        },
      ),
      putEvidence: vi.fn(async () => ({
        contentId: "40000000-0000-4000-8000-000000000001",
        digest: "a".repeat(64),
        byteLength: 12,
      })),
      executeOperation: vi.fn(async () => {
        turnAttempt += 1;
        return turnAttempt === 1
          ? { kind: "provider-turn-state", state: "running" }
          : {
              kind: "provider-turn-state",
              state: "failed",
              failure: { code: "provider-unavailable", message: "Provider is busy." },
            };
      }),
    } as never;

    render(
      <CoordinatorProposalCards
        controller={value}
        coordinatorThreadId={ids.thread as never}
        onOpenThread={onOpenThread}
        projectId={ids.project as never}
      />,
    );

    const approveAll = await screen.findByRole("button", { name: "Approve all (2)" });
    await waitFor(() => expect(approveAll).toBeEnabled());
    fireEvent.click(approveAll);

    const openWorker = await screen.findByRole("button", { name: "Open Worker 02" });
    expect(
      screen.getByText(/1 approved worker was created, but its first turn did not start/i),
    ).toBeVisible();
    fireEvent.click(openWorker);
    expect(onOpenThread).toHaveBeenCalledWith(createdIds[1]);
  });
});

const ids = {
  checkout: "40000000-0000-4000-8000-000000000001",
  project: "20000000-0000-4000-8000-000000000001",
  thread: "10000000-0000-4000-8000-000000000001",
} as const;

function controller(): CheckoutThreadController {
  const now = "2026-07-21T12:00:00.000Z" as never;
  const checkout = {
    id: ids.checkout,
    repositoryId: `repo_${"a".repeat(64)}`,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "development", oid: "a".repeat(40) },
    observedAt: now,
  } as const;
  const thread = {
    id: ids.thread,
    projectId: ids.project,
    bindingRevisionId: "30000000-0000-4000-8000-000000000001",
    repositoryId: checkout.repositoryId,
    checkoutId: checkout.id,
    title: "Controller foundation",
    lifecycle: "active",
    providerInstanceId: "50000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/controller",
      remoteName: "origin",
      proposedBaseRepository: "octocat/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as const;
  return {
    activeView: { checkout, lastSequence: 1, thread } as never,
    accessNotice: undefined,
    setAccessNotice: vi.fn(),
    announceFirstPrompt: vi.fn(),
    answerProviderRequest: vi.fn(async () => true),
    forceStopTurn: vi.fn(async () => false),
    cancelTurn: vi.fn(async () => true),
    archiveThread: vi.fn(async () => ({ status: "ok" }) as const),
    restoreThread: vi.fn(async () => ({ status: "ok" }) as const),
    rememberListedThreads: vi.fn(),
    readUnlistedThread: vi.fn(async () => undefined),
    completeThread: vi.fn(async () => ({ status: "ok" }) as const),
    restoreThreadDoneMark: vi.fn(async () => ({ status: "ok" }) as const),
    unlinkPullRequest: vi.fn(),
    reopenThread: vi.fn(async () => ({ status: "ok" }) as const),
    loadPendingChecks: vi.fn(async () => []),
    snoozeThread: vi.fn(async () => ({ status: "ok" }) as const),
    wakeThread: vi.fn(async () => ({ status: "ok" }) as const),
    moveThread: vi.fn(async () => ({ status: "ok" }) as const),
    sendBackTurn: vi.fn(async () => ({ status: "ok" }) as const),
    sendPullRequestLineNotes: vi.fn(async () => ({ status: "sent" }) as const),
    threadUsage: { inputTokens: 0, outputTokens: 0, limits: [] },
    restoreUndo: undefined,
    rewoundAfterSession: false,
    noteRestoreUndo: vi.fn(),
    forkThread: vi.fn(async () => undefined),
    mergeForkContext: vi.fn(async () => undefined),
    renameThread: vi.fn(async () => true),
    setThreadPin: vi.fn(async () => ({ status: "ok" as const })),
    setThreadCoordinator: vi.fn(async () => ({ status: "ok" as const })),
    setThreadCoordinatorBounds: vi.fn(async () => ({ status: "ok" as const })),
    setThreadCoordinatorChoices: vi.fn(async () => ({ status: "ok" as const })),
    setThreadCoordinatorDoneWhen: vi.fn(async () => ({ status: "ok" as const })),
    setThreadCoordinatorScope: vi.fn(async () => ({ status: "ok" as const })),
    previewThreadDirection: vi.fn(async () => ({ status: "refused" as const, message: "" })),
    directThreads: vi.fn(async () => ({ status: "refused" as const, message: "" })),
    handBackThread: vi.fn(async () => ({ status: "refused" as const, message: "" })),
    previewThreadCoordinatorChange: vi.fn(async () => ({
      status: "refused" as const,
      message: "No preview here.",
    })),
    setThreadCoordinatorWake: vi.fn(async () => ({ status: "ok" as const })),
    setThreadMessageWake: vi.fn(async () => ({ status: "ok" as const })),
    setThreadRestartContinuation: vi.fn(async () => ({ status: "ok" as const })),
    setThreadAutoSettle: vi.fn(async () => ({ status: "ok" as const })),
    rebindThreadCheckout: vi.fn(async () => undefined),
    reloadThreadView: vi.fn(async () => undefined),

    turnActivity: new Map(),
    turnErrorInTranscript: false,
    providerRequests: [],
    providerAnswerRefusal: undefined,
    bootstrap: {
      checkouts: [checkout],
      settings: { defaultExecutionPolicy: "approval-gated" } as never,
      threads: [thread],
    } as never,
    client: { queryBoard: vi.fn(async () => boardView([])) } as never,
    editorDrafts: {
      clear: vi.fn(),
      read: vi.fn(),
      write: vi.fn(),
    },
    errorCategory: undefined,
    errorMessage: undefined,
    firstPromptInFlight: undefined,
    conversation: [],
    conversationHistory: "loaded" as const,
    dismissPullRequestOffer: vi.fn(async () => true),
    completeFollowUp: vi.fn(async () => true),
    execute: vi.fn(),
    followUps: new Map(),
    lastExecuteError: { current: undefined },
    lastStartRefusal: { current: undefined },
    lastRefusedTurn: { current: undefined },
    markFollowUp: vi.fn(async () => true),
    markThreadRead: vi.fn(),
    markProjectReportsRead: vi.fn(),
    refreshConversation: vi.fn(() => true),
    earlierConversation: undefined,
    loadEarlierConversation: vi.fn(),
    refreshNavigation: vi.fn(async () => undefined),
    navigation: [],
    pendingDraft: "",
    pendingDraftCaret: 0,
    draftStagedDropped: false,
    draftPersistError: undefined,
    markDraftStagedDropped: vi.fn(),
    purgeThreadDraft: vi.fn(),
    refreshFollowUp: vi.fn(async () => undefined),
    retry: vi.fn(),
    sendFollowUp: vi.fn(async () => true),
    setPendingDraft: vi.fn(),
    setPendingDraftCaret: vi.fn(),
    showTurnRefusal: vi.fn(),
    startThreadTurn: vi.fn(async () => true),
    status: "ready",
    turnError: undefined,
    turnErrorCategory: undefined,
    turnStatus: "idle",
    turnUsageLimit: undefined,
    latestProviderTurnOperationId: undefined,
    restartCutOffTurnOperationId: undefined,
    updateSettings: vi.fn(),
  };
}

function navigationThread(overrides: {
  readonly threadId: string;
  readonly title: string;
}): CheckoutThreadController["navigation"][number] {
  return {
    executionPolicy: "approval-gated",
    lifecycle: "active",
    providerInstanceId: "provider-one" as never,
    projectId: ids.project as never,
    threadId: overrides.threadId as never,
    title: overrides.title,
  };
}

function boardView(cards: ReadonlyArray<CodeBoardCard>): CodeBoardView {
  return {
    version: 1,
    query: { version: 1 },
    cards,
    generatedAt: "2026-08-10T00:00:00.000Z",
  } as CodeBoardView;
}

function boardCard(overrides: Partial<CodeBoardCard>): CodeBoardCard {
  return {
    threadId: ids.thread,
    projectId: ids.project,
    checkoutId: ids.checkout,
    checkoutKind: "existing-worktree",
    title: "Controller foundation",
    status: "in-progress",
    statusReason: "executing",
    outcomeKind: "opened-pr",
    deliverySatisfaction: "pending",
    providerInstanceId: "50000000-0000-4000-8000-000000000001" as never,
    modelId: "model-a" as never,
    executing: true,
    worktree: { kind: "unavailable", checkoutId: ids.checkout },
    changedFiles: { kind: "unavailable" },
    linkedPullRequest: { kind: "none", freshness: "fresh" },
    pullRequestSummaries: { items: [], hiddenCount: 0 },
    checks: { freshness: "fresh", state: "unknown" },
    reviewState: { freshness: "fresh", state: "unknown" },
    childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
    recovery: { kind: "ok" },
    githubFreshness: "fresh",
    followUp: false,
    lastMeaningfulActivityAt: null,
    ...overrides,
  } as unknown as CodeBoardCard;
}
