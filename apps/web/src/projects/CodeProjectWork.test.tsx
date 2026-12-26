import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { decodeCodeProjectReport, decodeCodeThreadId } from "@octant/contracts/code";
import { otherProjectId, projectConversationCodes, projectId } from "../App.test-fixtures";
import { CodeProjectWork } from "./CodeProjectWork";

async function projectReportFixture() {
  const client = await projectConversationCodes();
  const { threads } = await client.bootstrap();
  const worker = threads.find((thread) => thread.coordinatorThreadId !== undefined);
  if (worker?.coordinatorThreadId === undefined) throw new Error("Expected a Project worker.");
  return {
    worker: {
      threadId: worker.id,
      projectId,
      title: worker.title,
      lifecycle: worker.lifecycle,
      providerInstanceId: worker.providerInstanceId,
      executionPolicy: worker.executionPolicy,
    },
    props: {
      projectId,
      conversationId: worker.coordinatorThreadId,
      client,
      reportSequence: 2,
      reportCount: 1,
      onRead: vi.fn(),
      onOpen: vi.fn(),
      onOpenBeside: vi.fn(),
    },
  };
}

describe("the Project report", () => {
  it("introduces the Project coordinator before it has workers or reports", async () => {
    const { props } = await projectReportFixture();
    vi.mocked(props.client.execute).mockResolvedValue({
      kind: "project-report-page",
      reports: [],
    });
    render(<CodeProjectWork {...props} reportSequence={0} reportCount={0} threads={[]} />);
    expect(await screen.findByText(/Project coordinator answers questions here/)).toBeVisible();
    expect(screen.queryByRole("region", { name: "Project report" })).toBeNull();
  });

  it("keeps a decision outstanding after reading and shows the same result once after the answer", async () => {
    const { props, worker } = await projectReportFixture();
    const row = { ...worker, coordinatorThreadId: props.conversationId };
    const view = render(<CodeProjectWork {...props} threads={[{ ...row, awaitingInput: true }]} />);
    const summary = "Retry coverage now includes interrupted downloads.";
    expect(await screen.findByText(summary)).toBeVisible();
    const report = within(screen.getByRole("article"));
    expect(report.getByText("Coordinated here in the Project conversation")).toBeVisible();
    expect(report.queryByRole("button", { name: /Open coordinator/ })).toBeNull();
    await waitFor(() => expect(props.onRead).toHaveBeenCalledWith(props.conversationId, 2));
    expect(screen.getByText(/Needs you \(1\)/)).toBeVisible();
    view.rerender(<CodeProjectWork {...props} threads={[row]} />);
    expect(props.client.execute).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(summary)).toHaveLength(1);
    expect(screen.getByText(/Needs you \(0\)/)).toBeVisible();
  });

  it("opens the report's own coordinator while it still coordinates this Project", async () => {
    const { props, worker } = await projectReportFixture();
    const owner = {
      ...worker,
      threadId: decodeCodeThreadId("00000000-0000-4000-8000-000000000893"),
      title: "Release planning",
    };
    const row = { ...worker, coordinatorThreadId: owner.threadId };
    const active = { ...owner, coordinator: true as const };
    const other = {
      ...active,
      threadId: decodeCodeThreadId("00000000-0000-4000-8000-000000000894"),
      title: "Dependency audit",
    };
    const view = render(<CodeProjectWork {...props} threads={[other, row, active]} />);
    const report = within(await screen.findByRole("article"));
    fireEvent.click(report.getByRole("button", { name: "Open coordinator Release planning" }));
    expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(owner.threadId, owner.title);
    expect(props.onOpenBeside).not.toHaveBeenCalled();

    view.rerender(<CodeProjectWork {...props} threads={[other, row, owner]} />);
    expect(report.getByText("Former coordinator · Release planning")).toBeVisible();
    expect(report.queryByRole("button", { name: /Open coordinator/ })).toBeNull();
    view.rerender(
      <CodeProjectWork {...props} threads={[row, { ...active, projectId: otherProjectId }]} />,
    );
    expect(report.getByText("Coordinator unavailable")).toBeVisible();
    expect(report.queryByText(/Release planning/)).toBeNull();
    view.rerender(<CodeProjectWork {...props} threads={[]} />);
    expect(report.getByText("Coordinator unavailable")).toBeVisible();
    fireEvent.click(report.getByRole("button", { name: worker.title }));
    expect(props.onOpen).toHaveBeenLastCalledWith(worker.threadId, worker.title);
    expect(props.client.execute).toHaveBeenCalledTimes(1);
  });

  it("keeps earlier pages open across a rewind and marks only the newest report as read", async () => {
    const client = await projectConversationCodes();
    const { threads } = await client.bootstrap();
    const worker = threads.find((thread) => thread.coordinatorThreadId !== undefined);
    if (worker?.coordinatorThreadId === undefined) throw new Error("Expected a Project worker.");
    const reports = Array.from({ length: 28 }, (_, index) => {
      const sequence = 28 - index;
      return decodeCodeProjectReport({
        workerId: worker.id,
        operationId: `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
        sequence,
        title: worker.title,
        state: "completed",
        summary: `Result ${sequence}`,
        updatedAt: worker.updatedAt,
      });
    });
    const newest = reports[0];
    const boundary = reports[24];
    const shifted = reports[25];
    const retained = reports[26];
    const rewound = reports[27];
    if (!newest || !boundary || !shifted || !retained || !rewound)
      throw new Error("Expected two report pages.");
    let visible = reports;
    const execute = vi.fn<typeof client.execute>(async (command) => {
      if (command.kind !== "read-code-project-report-page")
        throw new Error("Expected a report read.");
      const before = command.before;
      const remaining = visible.filter(
        (row) => before === undefined || row.sequence < before.sequence,
      );
      const page = remaining.slice(0, 25);
      const last = page.at(-1);
      return {
        kind: "project-report-page",
        reports: page,
        ...(remaining.length > page.length && last
          ? { next: { sequence: last.sequence, operationId: last.operationId } }
          : {}),
      };
    });
    const onRead = vi.fn();
    const props = {
      projectId,
      conversationId: worker.coordinatorThreadId,
      client: { ...client, execute },
      reportSequence: newest.sequence,
      reportCount: visible.length,
      onRead,
      onOpen: vi.fn(),
      onOpenBeside: vi.fn(),
      threads: [],
    };
    const view = render(<CodeProjectWork {...props} />);
    expect(await screen.findByText(newest.summary)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Load earlier reports" }));
    expect(await screen.findByText(retained.summary)).toBeVisible();
    expect(screen.getAllByText(newest.summary)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load earlier reports" })).toBeNull();
    expect(execute).toHaveBeenLastCalledWith(
      {
        kind: "read-code-project-report-page",
        projectId,
        before: { sequence: boundary.sequence, operationId: boundary.operationId },
      },
      expect.any(AbortSignal),
    );
    expect(screen.getByText(rewound.summary)).toBeVisible();
    visible = visible.filter((row) => row.operationId !== rewound.operationId);
    view.rerender(<CodeProjectWork {...props} reportCount={visible.length} />);
    await waitFor(() => expect(screen.queryByText(rewound.summary)).toBeNull());
    expect(screen.getByText(retained.summary)).toBeVisible();
    expect(screen.getByText(boundary.summary)).toBeVisible();
    visible = visible.filter((row) => row.operationId !== boundary.operationId);
    view.rerender(<CodeProjectWork {...props} reportCount={visible.length} />);
    await waitFor(() => expect(screen.queryByText(boundary.summary)).toBeNull());
    expect(screen.getByText(newest.summary)).toBeVisible();
    expect(screen.getAllByText(shifted.summary)).toHaveLength(1);
    expect(screen.getByText(retained.summary)).toBeVisible();
    expect(execute).toHaveBeenLastCalledWith(
      {
        kind: "read-code-project-report-page",
        projectId,
        before: { sequence: shifted.sequence, operationId: shifted.operationId },
      },
      expect.any(AbortSignal),
    );
    expect(onRead.mock.calls).toEqual([[worker.coordinatorThreadId, newest.sequence]]);
  });

  it("filters reports and lets the person settle a completed Project conversation worker inline", async () => {
    const { props, worker } = await projectReportFixture();
    const otherOwnerId = decodeCodeThreadId("00000000-0000-4000-8000-000000000893");
    const otherWorkerId = decodeCodeThreadId("00000000-0000-4000-8000-000000000895");
    vi.mocked(props.client.execute).mockResolvedValue({
      kind: "project-report-page",
      reports: [
        decodeCodeProjectReport({
          workerId: worker.threadId,
          operationId: "00000000-0000-4000-8000-000000000021",
          sequence: 21,
          title: worker.title,
          state: "completed",
          summary: "Own worker finished cleanly.",
          updatedAt: "2026-11-10T12:05:00.000Z",
        }),
        decodeCodeProjectReport({
          workerId: otherWorkerId,
          operationId: "00000000-0000-4000-8000-000000000020",
          sequence: 20,
          title: "Other coordinator worker",
          state: "completed",
          summary: "Owned by release coordinator.",
          updatedAt: "2026-11-10T12:04:00.000Z",
        }),
      ],
    });
    const onSettleWorker = vi.fn();
    render(
      <CodeProjectWork
        {...props}
        onSettleWorker={onSettleWorker}
        threads={[
          { ...worker, coordinatorThreadId: props.conversationId },
          {
            ...worker,
            threadId: otherOwnerId,
            title: "Release coordinator",
            coordinator: true as const,
          },
          {
            ...worker,
            threadId: otherWorkerId,
            title: "Other coordinator worker",
            coordinatorThreadId: otherOwnerId,
          },
        ]}
      />,
    );
    expect(await screen.findByText("Own worker finished cleanly.")).toBeVisible();
    expect(screen.getByText("Owned by release coordinator.")).toBeVisible();

    // Only the Project conversation's own unsettled completed worker gets an inline Settle button.
    const settleButtons = screen.getAllByRole("button", { name: "Settle" });
    expect(settleButtons).toHaveLength(1);
    const [settleButton] = settleButtons;
    if (settleButton === undefined) throw new Error("Expected Settle button.");
    fireEvent.click(settleButton);
    expect(onSettleWorker).toHaveBeenCalledWith(worker.threadId);

    // Filter down to other coordinators' reports.
    fireEvent.click(screen.getByRole("button", { name: "Other coordinators" }));
    expect(screen.queryByText("Own worker finished cleanly.")).toBeNull();
    expect(screen.getByText("Owned by release coordinator.")).toBeVisible();

    // A filter nothing matches offers its way back.
    fireEvent.click(screen.getByRole("button", { name: "Needs you" }));
    expect(screen.queryByRole("article")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });

  it("names the brief's model roles and models as the rest of the app does", async () => {
    const { props } = await projectReportFixture();
    vi.mocked(props.client.execute).mockResolvedValue({ kind: "project-report-page", reports: [] });
    const nativeHarnessClient = {
      routing: vi.fn(async () => ({
        configuration: {
          slots: [
            { id: "smol", candidates: [{ providerInstanceId: "one", modelId: "small-1" }] },
            {
              id: "release-notes",
              label: "Release notes",
              candidates: [{ providerInstanceId: "one", modelId: "large-1" }],
            },
          ],
        },
      })),
    };
    render(
      <CodeProjectWork
        {...props}
        brief={{ startingLabel: "Start without asking", autoReviewLabel: "Off" }}
        modelName={(model) => (model.modelId === "small-1" ? "Small One" : "Large One")}
        nativeHarnessClient={nativeHarnessClient as never}
        reportCount={0}
        reportSequence={0}
        threads={[]}
      />,
    );
    fireEvent.click(screen.getByText("Project brief"));
    expect(
      await screen.findByText("Small jobs: Small One · Release notes: Large One"),
    ).toBeVisible();
  });

  it("says how workers start and are reviewed on the closed Project brief and starts a coordinator", async () => {
    const { props } = await projectReportFixture();
    vi.mocked(props.client.execute).mockResolvedValue({
      kind: "project-report-page",
      reports: [],
    });
    const onNewCoordinator = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <CodeProjectWork
        {...props}
        brief={{
          startingLabel: "Start without asking",
          autoReviewLabel: "On",
          onOpenSettings,
        }}
        onNewCoordinator={onNewCoordinator}
        reportCount={0}
        reportSequence={0}
        threads={[]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "New coordinator" }));
    expect(onNewCoordinator).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Project brief")).toBeVisible();
    expect(
      screen.getByText("Starting workers: Start without asking · Automatic worker review: On"),
    ).toBeVisible();
    fireEvent.click(screen.getByText("Edit in Settings"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("shows report diff evidence, inline follow-up, request review, and lazy Project brief details", async () => {
    const { props, worker } = await projectReportFixture();
    vi.mocked(props.client.execute).mockResolvedValue({
      kind: "project-report-page",
      reports: [
        decodeCodeProjectReport({
          workerId: worker.threadId,
          operationId: "00000000-0000-4000-8000-000000000031",
          sequence: 31,
          title: worker.title,
          state: "completed",
          summary: "Implemented migration and tests.",
          updatedAt: "2026-11-10T12:10:00.000Z",
          evidence: { changedFiles: 3, insertions: 48, deletions: 12 },
        }),
      ],
    });
    const onSendFollowUp = vi.fn();
    const onRequestReview = vi.fn();
    const loadDetails = vi.fn(async () => ({
      projectInstructions: "Always run bun run test before handoff.",
      orchestrationInstructions: "Prefer cross-provider reviewers.",
      memoryCount: 2,
      memoryItems: ["Uses strict Effect schemas."],
      modelRoles: [{ role: "Reviewer", model: "claude-opus-4" }],
    }));

    render(
      <CodeProjectWork
        {...props}
        brief={{
          startingLabel: "Start without asking",
          autoReviewLabel: "Off",
          loadDetails,
        }}
        onRequestReview={onRequestReview}
        onSendFollowUp={onSendFollowUp}
        threads={[{ ...worker, coordinatorThreadId: props.conversationId }]}
      />,
    );

    const changes = await screen.findByText("3 files ·");
    expect(changes).toHaveTextContent("3 files · +48 −12");
    expect(within(changes).getByText("+48")).toHaveAttribute("data-diff-kind", "addition");
    expect(within(changes).getByText("−12")).toHaveAttribute("data-diff-kind", "deletion");
    // Lazy brief details load only when opened.
    expect(loadDetails).not.toHaveBeenCalled();
    const briefSummary = screen.getByText("Project brief");
    fireEvent.click(briefSummary);
    expect(await screen.findByText("Always run bun run test before handoff.")).toBeVisible();
    expect(screen.getByText("Prefer cross-provider reviewers.")).toBeVisible();
    expect(screen.getByText("Uses strict Effect schemas.")).toBeVisible();
    expect(screen.getByText("Reviewer: claude-opus-4")).toBeVisible();

    // Request review button dispatches for the completed worker.
    fireEvent.click(screen.getByRole("button", { name: "Request review" }));
    expect(onRequestReview).toHaveBeenCalledWith(worker.threadId, worker.title);

    // Inline follow-up submits text directly to the worker.
    fireEvent.click(screen.getByRole("button", { name: "Follow up" }));
    const input = screen.getByLabelText(`Follow-up for ${worker.title}`);
    fireEvent.change(input, { target: { value: "Also cover empty input." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSendFollowUp).toHaveBeenCalledWith(worker.threadId, "Also cover empty input.");
  });

  it("omits typedByPerson on generated review requests and retains follow-up text when a turn fails", async () => {
    const { props, worker } = await projectReportFixture();
    const { threads } = await props.client.bootstrap();
    vi.mocked(props.client.execute).mockResolvedValue({
      kind: "project-report-page",
      reports: [
        decodeCodeProjectReport({
          workerId: worker.threadId,
          operationId: "00000000-0000-4000-8000-000000000032",
          sequence: 32,
          title: worker.title,
          state: "completed",
          summary: "Ready for verification.",
          updatedAt: "2026-11-10T12:12:00.000Z",
        }),
      ],
    });
    const putEvidence = vi.fn(async () => ({
      contentId: "60000000-0000-4000-8000-000000000011" as never,
      digest: "c".repeat(64) as never,
      byteLength: 80,
    }));
    const executeOperation = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "provider-turn-state",
        operationId: "70000000-0000-4000-8000-000000000011",
        state: "running",
      })
      .mockResolvedValueOnce({
        kind: "operation-failed",
        operationId: "70000000-0000-4000-8000-000000000012",
        failure: { category: "unavailable", message: "Provider is busy." },
      });
    const client = { ...props.client, putEvidence, executeOperation } as typeof props.client;

    render(
      <CodeProjectWork
        {...props}
        client={client}
        codeThreads={threads}
        threads={[{ ...worker, coordinatorThreadId: props.conversationId }]}
      />,
    );

    expect(await screen.findByText("Ready for verification.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Request review" }));
    await waitFor(() => expect(executeOperation).toHaveBeenCalledTimes(1));
    expect(executeOperation.mock.calls[0]?.[0]).not.toHaveProperty("typedByPerson");
    // The request names the worker by its title; the id travels beside the words.
    expect(executeOperation.mock.calls[0]?.[0]).toMatchObject({
      threadMentionIds: [worker.threadId],
    });
    expect(putEvidence).toHaveBeenCalledWith(
      props.conversationId,
      `Start a Reviewer worker from another provider to review #[${worker.title}], and report its findings here.`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Follow up" }));
    const input = screen.getByLabelText(`Follow-up for ${worker.title}`);
    fireEvent.change(input, { target: { value: "Keep this draft on refusal." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    const failure = await screen.findByText("Couldn't send the follow-up. Provider is busy.");
    expect(screen.getByRole("article")).toContainElement(failure);
    expect(executeOperation.mock.calls[1]?.[0]).toMatchObject({ typedByPerson: true });
    expect(screen.getByLabelText(`Follow-up for ${worker.title}`)).toHaveValue(
      "Keep this draft on refusal.",
    );
  });

  it("answers on the report itself and never drops the keyboard's place", async () => {
    const { props, worker } = await projectReportFixture();
    const row = { ...worker, coordinatorThreadId: props.conversationId };
    const actions = {
      onRequestReview: vi.fn(async () => undefined),
      onSendFollowUp: vi.fn(async () => undefined),
      onSettleWorker: vi.fn(async () => undefined),
    };
    const view = render(<CodeProjectWork {...props} {...actions} threads={[row]} />);
    const article = await screen.findByRole("article");
    const followUp = within(article).getByRole("button", { name: "Follow up" });

    await userEvent.click(followUp);
    const field = screen.getByLabelText(`Follow-up for ${worker.title}`);
    expect(field).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(field).not.toBeInTheDocument();
    expect(followUp).toHaveFocus();

    await userEvent.click(followUp);
    await userEvent.keyboard("Cover the empty case too.{Enter}");
    expect(actions.onSendFollowUp).toHaveBeenCalledWith(
      worker.threadId,
      "Cover the empty case too.",
    );
    await waitFor(() => expect(followUp).toHaveFocus());

    await userEvent.click(within(article).getByRole("button", { name: "Request review" }));
    expect(await within(article).findByText(/· Review requested$/)).toBeVisible();
    expect(within(article).queryByRole("button", { name: "Request review" })).toBeNull();
    expect(article).toHaveFocus();

    await userEvent.click(within(article).getByRole("button", { name: "Settle" }));
    view.rerender(
      <CodeProjectWork {...props} {...actions} threads={[{ ...row, markedDone: true }]} />,
    );
    expect(await within(article).findByText(/· Settled · Review requested$/)).toBeVisible();
    expect(article).toHaveFocus();
  });

  it("says whom a stopped worker waits for on its newest report, never Finished", async () => {
    const { props, worker } = await projectReportFixture();
    const row = { ...worker, coordinatorThreadId: props.conversationId };
    const reports = [2, 1].map((sequence) =>
      decodeCodeProjectReport({
        workerId: worker.threadId,
        operationId: `00000000-0000-4000-8000-00000000006${String(sequence)}`,
        sequence,
        title: worker.title,
        state: "completed",
        summary: `Result ${String(sequence)}`,
        updatedAt: "2026-11-10T12:10:00.000Z",
      }),
    );
    vi.mocked(props.client.execute).mockResolvedValue({ kind: "project-report-page", reports });
    const outcomes = () =>
      screen
        .getAllByRole("article")
        .map((article) => article.querySelector(".project-work__outcome")?.textContent);
    const view = render(<CodeProjectWork {...props} threads={[{ ...row, awaitingInput: true }]} />);
    await screen.findByText("Result 2");
    expect(outcomes()).toEqual(["Needs you", "Finished · Needs you"]);
    view.rerender(
      <CodeProjectWork {...props} threads={[{ ...row, waitingForCoordinator: true }]} />,
    );
    expect(outcomes()).toEqual(["Waiting", "Finished"]);
    // A later turn that stops for an approval leaves the report before it as it ended.
    view.rerender(
      <CodeProjectWork {...props} threads={[{ ...row, awaitingInput: true, executing: true }]} />,
    );
    expect(outcomes()).toEqual(["Finished · Needs you", "Finished · Needs you"]);
    view.rerender(<CodeProjectWork {...props} threads={[row]} />);
    expect(outcomes()).toEqual(["Finished", "Finished"]);
  });

  it("lists a worker that waits before its first report under Needs you", async () => {
    const { props, worker } = await projectReportFixture();
    const row = { ...worker, coordinatorThreadId: props.conversationId };
    const reports = [1, 2].map((sequence) =>
      decodeCodeProjectReport({
        workerId: worker.threadId,
        operationId: `00000000-0000-4000-8000-00000000005${String(sequence)}`,
        sequence,
        title: worker.title,
        state: "completed",
        summary: `Result ${String(sequence)}`,
        updatedAt: "2026-11-10T12:10:00.000Z",
      }),
    );
    vi.mocked(props.client.execute).mockResolvedValue({ kind: "project-report-page", reports });
    const waiting = {
      ...row,
      threadId: decodeCodeThreadId("00000000-0000-4000-8000-000000000897"),
      title: "Pick the retry limit",
      awaitingInput: true,
    };
    render(<CodeProjectWork {...props} threads={[row, waiting]} />);
    expect(await screen.findByText(/Needs you \(1\)/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Needs you" }));
    const list = within(screen.getByRole("list", { name: "Workers that need you" }));
    await userEvent.click(list.getByRole("button", { name: waiting.title }));
    expect(props.onOpen).toHaveBeenCalledWith(waiting.threadId, waiting.title);
    expect(screen.queryByText(/No reports match/)).toBeNull();
  });

  it("says when the Project brief has no memory or instructions", async () => {
    const { props } = await projectReportFixture();
    render(
      <CodeProjectWork
        {...props}
        brief={{
          startingLabel: "Ask first",
          autoReviewLabel: "Off",
          loadDetails: async () => ({ memoryCount: 0, memoryItems: [], modelRoles: [] }),
        }}
        threads={[]}
      />,
    );
    await userEvent.click(screen.getByText("Project brief"));
    expect(await screen.findByText("No memory or instructions yet.")).toBeVisible();
  });

  it("routes review requests to the worker's owning coordinator and hides review for former coordinators", async () => {
    const { props, worker } = await projectReportFixture();
    const { threads } = await props.client.bootstrap();
    const otherCoordinatorId =
      "10000000-0000-4000-8000-000000000088" as typeof props.conversationId;
    const formerCoordinatorId =
      "10000000-0000-4000-8000-000000000089" as typeof props.conversationId;
    const formerWorkerId = "10000000-0000-4000-8000-000000000090" as typeof worker.threadId;
    const baseThread = threads[0]!;
    const codeThreads = [
      ...threads,
      {
        ...baseThread,
        id: otherCoordinatorId,
        title: "Focused coordinator",
        coordinator: true as const,
      },
      {
        ...baseThread,
        id: formerCoordinatorId,
        title: "Former coordinator",
      },
      {
        ...baseThread,
        id: formerWorkerId,
        title: "Former worker",
        coordinatorThreadId: formerCoordinatorId,
      },
    ];
    vi.mocked(props.client.execute).mockResolvedValue({
      kind: "project-report-page",
      reports: [
        decodeCodeProjectReport({
          workerId: worker.threadId,
          operationId: "00000000-0000-4000-8000-000000000041",
          sequence: 41,
          updatedAt: "2026-11-10T00:05:00.000Z",
          title: worker.title,
          state: "completed",
          summary: "Finished under focused coordinator.",
        }),
        decodeCodeProjectReport({
          workerId: formerWorkerId,
          operationId: "00000000-0000-4000-8000-000000000042",
          sequence: 42,
          updatedAt: "2026-11-10T00:04:00.000Z",
          title: "Former worker",
          state: "completed",
          summary: "Finished under former coordinator.",
        }),
      ],
    });
    const putEvidence = vi.fn().mockResolvedValue({
      contentId: "60000000-0000-4000-8000-000000000041",
      digest: "a".repeat(64),
      byteLength: 42,
    });
    const executeOperation = vi.fn().mockResolvedValue({
      kind: "provider-turn-state",
      operationId: "70000000-0000-4000-8000-000000000041",
      state: "running",
    });
    const client = { ...props.client, putEvidence, executeOperation } as typeof props.client;

    render(
      <CodeProjectWork
        {...props}
        client={client}
        codeThreads={codeThreads}
        threads={[
          {
            ...worker,
            threadId: otherCoordinatorId,
            title: "Focused coordinator",
            coordinator: true,
          },
          {
            ...worker,
            threadId: formerCoordinatorId,
            title: "Former coordinator",
          },
          { ...worker, coordinatorThreadId: otherCoordinatorId },
          {
            ...worker,
            threadId: formerWorkerId,
            title: "Former worker",
            coordinatorThreadId: formerCoordinatorId,
          },
        ]}
      />,
    );

    expect(await screen.findByText("Finished under focused coordinator.")).toBeVisible();
    const reviewButtons = screen.getAllByRole("button", { name: "Request review" });
    // Only the report under the active owning coordinator offers Request review.
    expect(reviewButtons).toHaveLength(1);
    fireEvent.click(reviewButtons[0]!);
    await waitFor(() => expect(executeOperation).toHaveBeenCalledTimes(1));
    expect(executeOperation.mock.calls[0]?.[0]).toMatchObject({
      kind: "start-provider-turn",
      threadId: otherCoordinatorId,
    });
    expect(putEvidence).toHaveBeenCalledWith(otherCoordinatorId, expect.any(String));
  });
});
