import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PlaybookClientFailure, type PlaybookClient } from "@octant/client-runtime/playbook-client";
import type { PlaybooksView } from "@octant/contracts/playbook";
import CoordinatorPlaybooksPanel from "./CoordinatorPlaybooksPanel";

const THREAD = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const AT = "2026-12-08T10:00:00.000Z";

function view(): PlaybooksView {
  const steps = [
    { title: "Triage", instructions: "Sort the failures.", kind: "work" as const },
    {
      title: "Pick a fix",
      instructions: "Which fix should land first?",
      kind: "ask" as const,
      question: { choices: ["Retry", "Revert"] },
    },
    { title: "Ship", instructions: "Open the pull request.", kind: "work" as const },
  ];
  return {
    runs: [
      {
        playbookRunId: RUN as never,
        threadId: THREAD as never,
        projectId: "33333333-3333-4333-8333-333333333333" as never,
        playbookId: "44444444-4444-4444-8444-444444444444" as never,
        revisionId: "55555555-5555-4555-8555-555555555555" as never,
        name: "Fix the build",
        steps,
        startedAt: AT as never,
        stepStates: [
          { step: 1, status: "done", attempt: 1, resultSource: "helper", at: AT as never },
          { step: 2, status: "waiting-for-person", attempt: 0, at: AT as never },
          { step: 3, status: "pending", attempt: 0 },
        ],
      },
    ],
    playbooks: [],
  };
}

describe("the coordinator's Playbooks panel", () => {
  it("shows each run's steps and which step waits for the person, and answers it", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({ status: "ok" as const }));
    const client = { read: vi.fn(async () => view()), execute };
    render(
      <CoordinatorPlaybooksPanel
        client={client}
        coordinatorThreadId={THREAD}
        onClose={() => undefined}
        serverUrl="http://127.0.0.1:1"
        windowCapability="cap"
      />,
    );

    const run = await screen.findByRole("article", { name: "Fix the build" });
    const steps = within(run).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      expect.stringContaining("Finished, result from a helper"),
      expect.stringContaining("Needs you"),
      expect.stringContaining("Not started"),
    ]);
    const question = within(steps[1] as HTMLElement).getByText("Which fix should land first?");
    await user.click(screen.getByRole("button", { name: "Review “Pick a fix”" }));
    expect(question).toHaveFocus();
    expect(execute).not.toHaveBeenCalled();

    await user.type(within(run).getByLabelText("Reason (optional)"), "Smaller change");
    await user.click(within(run).getByRole("button", { name: "Revert" }));
    expect(execute).toHaveBeenCalledWith({
      kind: "answer-step",
      threadId: THREAD,
      playbookRunId: RUN,
      step: 2,
      choice: "Revert",
      reason: "Smaller change",
    });
  });

  it("asks before it stops a run or deletes a playbook, and says what goes", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({ status: "ok" as const }));
    const saved = {
      id: "66666666-6666-4666-8666-666666666666" as never,
      name: "Release",
      steps: view().runs[0]?.steps ?? [],
    } as unknown as PlaybooksView["playbooks"][number];
    const client = {
      read: vi.fn(async () => ({ ...view(), playbooks: [saved] })),
      execute,
    };
    render(
      <CoordinatorPlaybooksPanel
        client={client}
        coordinatorThreadId={THREAD}
        onClose={() => undefined}
        serverUrl="http://127.0.0.1:1"
        windowCapability="cap"
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Stop run…" }));
    const stop = await screen.findByRole("dialog", { name: "Stop Fix the build?" });
    expect(stop).toHaveTextContent("none of its later steps start");
    await user.click(within(stop).getByRole("button", { name: "Cancel" }));
    expect(execute).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Stop run…" }));
    await user.click(await screen.findByRole("button", { name: "Stop run" }));
    expect(execute).toHaveBeenCalledWith({
      kind: "stop-playbook-run",
      threadId: THREAD,
      playbookRunId: RUN,
    });

    await user.click(await screen.findByRole("button", { name: "Delete Release" }));
    const remove = await screen.findByRole("dialog", { name: "Delete Release?" });
    await user.click(within(remove).getByRole("button", { name: "Delete playbook" }));
    expect(execute).toHaveBeenLastCalledWith({
      kind: "delete-playbook",
      threadId: THREAD,
      name: "Release",
    });
  });

  it("shows the host's reason for a refusal and clears it once the playbooks load", async () => {
    const user = userEvent.setup();
    const read = vi
      .fn<() => Promise<PlaybooksView>>()
      .mockRejectedValueOnce(
        new PlaybookClientFailure("You cannot reach that thread's playbooks from here.", 403),
      )
      .mockResolvedValue(view());
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        status: "refused",
        error: "http-413",
        message: "That command is too large.",
      })
      .mockResolvedValue({ status: "ok" });
    const props = {
      client: { read, execute },
      coordinatorThreadId: THREAD,
      onClose: () => undefined,
      serverUrl: "http://127.0.0.1:1",
      windowCapability: "cap",
    };
    const { rerender } = render(<CoordinatorPlaybooksPanel {...props} />);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "You cannot reach that thread's playbooks from here.",
    );

    rerender(<CoordinatorPlaybooksPanel {...props} coordinatorThreadId={THREAD} key="again" />);
    const run = await screen.findByRole("article", { name: "Fix the build" });
    expect(screen.queryByRole("status")).toBeNull();

    await user.click(within(run).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("status")).toHaveTextContent("That command is too large.");
    await user.click(within(run).getByRole("button", { name: "Revert" }));
    await vi.waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("offers Retry step on a step that has used its attempts, and grants one more", async () => {
    const user = userEvent.setup();
    const failed = view();
    const run = failed.runs[0];
    if (run === undefined) throw new Error("no run");
    const withFailure: PlaybooksView = {
      ...failed,
      runs: [
        {
          ...run,
          stepStates: [
            {
              step: 1,
              status: "failed",
              attempt: 1,
              failure: { reason: "timed-out" },
              at: AT as never,
            },
            { step: 2, status: "pending", attempt: 0 },
            { step: 3, status: "pending", attempt: 0 },
          ],
        },
      ],
    };
    const execute = vi.fn(async () => ({ status: "ok" as const }));
    render(
      <CoordinatorPlaybooksPanel
        client={{ read: vi.fn(async () => withFailure), execute }}
        coordinatorThreadId={THREAD}
        onClose={() => undefined}
        serverUrl="http://127.0.0.1:1"
        windowCapability="cap"
      />,
    );
    expect(await screen.findByText("Failed: timed out")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Review “Pick a fix”" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry step: Triage" }));
    expect(execute).toHaveBeenCalledWith({
      kind: "retry-step",
      threadId: THREAD,
      playbookRunId: RUN,
      step: 1,
    });
  });

  it("pauses while hidden, refreshes on return and skips ticks during a slow read", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const read = vi.fn<PlaybookClient["read"]>().mockReturnValue(new Promise(() => undefined));
    const { unmount } = render(
      <CoordinatorPlaybooksPanel
        client={{ read, execute: vi.fn() }}
        coordinatorThreadId={THREAD}
        onClose={() => undefined}
        serverUrl="http://127.0.0.1:1"
        windowCapability="cap"
      />,
    );
    try {
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(read).not.toHaveBeenCalled();
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      expect(read).toHaveBeenCalledOnce();
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(read).toHaveBeenCalledOnce();
      unmount();
      expect(read.mock.calls[0]?.[1]?.aborted).toBe(true);
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps the old controls disabled when an answer finishes while hidden", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const updated = Promise.withResolvers<PlaybooksView>();
    const read = vi
      .fn<PlaybookClient["read"]>()
      .mockResolvedValueOnce(view())
      .mockReturnValue(updated.promise);
    const command = Promise.withResolvers<{ status: "ok" }>();
    const execute = vi.fn(() => command.promise);
    try {
      render(
        <CoordinatorPlaybooksPanel
          client={{ read, execute }}
          coordinatorThreadId={THREAD}
          onClose={() => undefined}
          serverUrl="http://127.0.0.1:1"
          windowCapability="cap"
        />,
      );
      const answer = await screen.findByRole("button", { name: "Revert" });
      fireEvent.click(answer);
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => command.resolve({ status: "ok" }));
      expect(read).toHaveBeenCalledOnce();
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      expect(read).toHaveBeenCalledTimes(2);
      expect(answer).toBeDisabled();
      await act(async () => updated.resolve(view()));
      expect(answer).toBeEnabled();
    } finally {
      visibility.mockRestore();
    }
  });

  it("drops the pending poll when an answer changes the playbook", async () => {
    vi.useFakeTimers();
    const stale = Promise.withResolvers<PlaybooksView>();
    const read = vi
      .fn<PlaybookClient["read"]>()
      .mockResolvedValueOnce(view())
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue({ runs: [], playbooks: [] });
    const execute = vi.fn(async () => ({ status: "ok" as const }));
    try {
      render(
        <CoordinatorPlaybooksPanel
          client={{ read, execute }}
          coordinatorThreadId={THREAD}
          onClose={() => undefined}
          serverUrl="http://127.0.0.1:1"
          windowCapability="cap"
        />,
      );
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(read).toHaveBeenCalledTimes(2);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Revert" }));
      });
      expect(execute).toHaveBeenCalledOnce();
      expect(read.mock.calls[1]?.[1]?.aborted).toBe(true);
      expect(read).toHaveBeenCalledTimes(3);
      await act(async () => stale.resolve(view()));
      expect(screen.queryByRole("article", { name: "Fix the build" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
