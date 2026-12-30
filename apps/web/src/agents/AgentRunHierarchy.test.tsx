import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { type AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { type AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import { decodeAgentRunId, decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { AgentRunHierarchy } from "./AgentRunHierarchy";
import { AgentRunResults } from "./AgentRunResults";
import { observedChildFixture, resultPacketFixture } from "./agentActivityFixtures";

const parentThreadId = decodeAgentRunParentThreadId("11111111-1111-4111-8111-111111111111");
const runId = decodeAgentRunId("22222222-2222-4222-8222-222222222222");

function emptyClient(overrides: Partial<AgentRunClient> = {}): AgentRunClient {
  return {
    center: vi.fn(async () => ({ items: [] })),
    conversation: vi.fn(async () => ({
      runId: "00000000-0000-4000-8000-000000000001" as never,
      parentThreadId,
      executionKind: "octant-managed" as const,
      modelId: "test-model" as never,
      lifecycleStatus: "running" as const,
      status: "live" as const,
      entries: [],
      truncated: false,
    })),
    parentSummary: vi.fn(async () => ({ parentThreadId, entries: [] })),
    acknowledge: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    cancel: vi.fn(async () => ({ results: [] })),
    steer: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    retry: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    resume: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    usageResume: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    snapshotCanvas: vi.fn(),
    ...overrides,
  };
}

function summaryEntry(overrides: {
  readonly lifecycleStatus: string;
  readonly task: string;
  readonly result?: {
    readonly reference: string;
    readonly text?: string;
    readonly truncated: boolean;
  };
}) {
  return {
    runId,
    requestId: "request-1",
    parentThreadId,
    role: "research",
    executionKind: "octant-managed",
    usageQuality: "provider-reported",
    resultAcknowledgement: { required: true, acknowledged: false },
    version: 3,
    updatedAt: "2026-08-01T15:01:00.000Z",
    ...overrides,
  };
}

describe("AgentRunHierarchy", () => {
  it.each([false, true])(
    "qualifies an unlisted file when its captured comparison is truncated: %s",
    (truncated) => {
      const packet = resultPacketFixture();
      render(
        <AgentRunResults
          packets={[
            {
              ...packet,
              files: { ...packet.files, reviewStatus: "available" },
              review: {
                capturedAt: packet.occurredAt,
                baseTree: "a".repeat(40),
                resultTree: "b".repeat(40),
                changedPaths: [],
                truncated,
              },
            },
          ]}
          truncated={false}
          onReviewChanges={vi.fn()}
        />,
      );
      expect(
        screen.getByText(
          truncated
            ? "Not in the retained part of the captured changes."
            : "Not listed in captured changes.",
        ),
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Review src/parser.ts" }),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps the files and checks of an attempt that waits, and drops one that left none", async () => {
    const packet = resultPacketFixture();
    const none = { status: "unavailable" as const, items: [] };
    const waiting = { ...packet, lifecycleStatus: "waiting" as const };
    const review = vi.fn();
    const results = (shown: typeof waiting) => (
      <AgentRunResults packets={[shown]} truncated={false} onReviewChanges={review} />
    );
    const view = render(
      results({
        ...waiting,
        files: { ...packet.files, reviewStatus: "available" },
        review: {
          capturedAt: packet.occurredAt,
          baseTree: "a".repeat(40),
          resultTree: "b".repeat(40),
          changedPaths: ["src/parser.ts"],
          truncated: false,
        },
      }),
    );
    expect(screen.getByRole("heading", { name: "Files" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "What stopped it" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Review changes" }));
    expect(review).toHaveBeenCalledOnce();
    view.rerender(results({ ...waiting, files: { ...packet.files, ...none }, checks: none }));
    expect(screen.queryByRole("region", { name: "Results" })).toBeNull();
  });

  it("inspects an observed child without sending its identity to managed conversation or controls", async () => {
    const user = userEvent.setup();
    const child = observedChildFixture({
      observationId: "opaque/provider/child",
      historyStatus: "conflicted",
      lifecycleStatus: "unknown",
    });
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [],
        observations: [child],
        observationsTruncated: true,
      })),
    });
    render(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        requestedView={{ kind: "child", runId: `observation:${child.observationId}` }}
      />,
    );
    await screen.findByRole("region", { name: "Observed agent" });
    await user.click(screen.getByRole("button", { name: "Agents" }));
    // Only these are dropped from the list: Octant keeps every agent it started.
    expect(
      await screen.findByText(
        "Earlier agents started by their provider are not kept in this list.",
      ),
    ).toBeVisible();
    await user.click(await screen.findByRole("button", { name: /^Inspect parser\. / }));
    expect(
      screen.getByText(/Started by its provider\. Octant can watch it but not control it\./),
    ).toBeVisible();
    expect(screen.getByText(/Conflicting reports; this agent/)).toBeVisible();
    expect(screen.getByText("Model unknown")).toBeVisible();
    expect(screen.getByText("Reading the parser")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Subagent actions" })).not.toBeInTheDocument();
    expect(client.conversation).not.toHaveBeenCalled();
    expect(client.cancel).not.toHaveBeenCalled();
    expect(client.acknowledge).not.toHaveBeenCalled();
  });

  it("discovers later observations in an idle panel and labels the last report when refresh fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const summary = vi
        .fn<AgentRunClient["parentSummary"]>()
        .mockResolvedValueOnce({ parentThreadId, entries: [] })
        .mockResolvedValueOnce({
          parentThreadId,
          entries: [],
          observations: [observedChildFixture()],
        })
        .mockRejectedValue(new Error("disconnected"));
      render(
        <AgentRunHierarchy
          client={emptyClient({ parentSummary: summary })}
          parentThreadId={parentThreadId}
        />,
      );
      await waitFor(() => expect(screen.getByText(/No agents yet/)).toBeVisible());
      await act(async () => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.getByRole("button", { name: /^Inspect parser\. / })).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(2_000));
      expect(screen.getByText(/Reconnecting. Showing what the agents last reported/)).toBeVisible();
      expect(screen.getByRole("button", { name: /^Inspect parser\. / })).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps result generations attributed to their recorded model and workspace", async () => {
    const user = userEvent.setup();
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            ...summaryEntry({ lifecycleStatus: "completed", task: "Review parser" }),
            resultPackets: [
              resultPacketFixture({ generation: 1 }),
              resultPacketFixture({ generation: 2, modelId: "second-model" }),
            ],
            resultsTruncated: true,
          },
        ],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /Review parser/ }));
    const history = screen.getByRole("region", { name: "Results" });
    expect(history).toHaveTextContent("Results of earlier attempts are not kept.");
    expect(history).toHaveTextContent(/second model/i);
    expect(history).toHaveTextContent("Reported by the agent, not checked by Octant.");
    // This attempt recorded no summary and no checks, so neither has a heading.
    expect(within(history).queryByRole("heading", { name: "Checks" })).toBeNull();
    expect(within(history).queryByRole("heading", { name: "Summary" })).toBeNull();
    expect(history).not.toHaveTextContent("/workspace/child");
    await user.click(within(history).getByRole("button", { name: "Technical details" }));
    expect(history).toHaveTextContent("/workspace/child");
    await user.click(within(history).getByRole("button", { name: /Attempt 1/ }));
    expect(history).toHaveTextContent(/first model/i);
    expect(history).not.toHaveTextContent("Checks passed");
  });

  it("shows recorded check output on request without treating tool completion as a passed check", async () => {
    const user = userEvent.setup();
    const packet = resultPacketFixture({
      reportedSummary: { status: "available", text: "Inspected the parser.", truncated: true },
      files: { status: "unavailable", reviewStatus: "unavailable", items: [] },
      checks: {
        status: "truncated",
        items: [
          {
            label: "Inspect source",
            outcome: "unknown",
            reference: "check-record",
            source: "host-recorded",
            toolExecution: {
              toolName: "read-file",
              requestId: "request-1",
              isError: false,
              output: "Captured source excerpt",
              truncated: true,
            },
          },
        ],
      },
    });
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            ...summaryEntry({ lifecycleStatus: "completed", task: "Review checks" }),
            resultPackets: [packet],
          },
        ],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /Review checks/ }));
    const history = screen.getByRole("region", { name: "Results" });
    expect(history).toHaveTextContent("Inspected the parser.");
    expect(history).toHaveTextContent("The summary was cut short.");
    expect(history).not.toHaveTextContent(/unavailable/);
    expect(history).toHaveTextContent("Inspect source · unknown");
    expect(history).not.toHaveTextContent("Captured source excerpt");
    await user.click(within(history).getByRole("button", { name: "Check evidence" }));
    expect(history).toHaveTextContent("Captured source excerpt");
    expect(history).toHaveTextContent("Recorded output is cut short.");
    expect(history).not.toHaveTextContent("passed");
  });

  it("says a queued run starts by itself and offers nothing that cannot work", async () => {
    const user = userEvent.setup();
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            ...summaryEntry({ lifecycleStatus: "waiting", task: "Check the costs" }),
            recoveryReason: "provider-capacity-saturated",
            heldBeforeStart: true as const,
            startsByItself: true as const,
            resultPackets: [
              resultPacketFixture({
                lifecycleStatus: "waiting",
                blockers: {
                  status: "recorded",
                  items: [
                    {
                      text: "provider-capacity-saturated",
                      reference: "blocker",
                      source: "lifecycle",
                    },
                  ],
                },
              }),
            ],
          },
        ],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /^Check the costs/ }));
    const page = screen.getByRole("region", { name: "Agent" });
    expect(page).toHaveTextContent("Waiting for a free place. It starts by itself.");
    expect(page).toHaveTextContent("It has not started yet.");
    expect(page).not.toHaveTextContent(/saturated|unavailable|no longer connected|Attempt/);
    expect(within(page).queryByRole("button", { name: /Resume|Steer/ })).toBeNull();
    expect(within(page).getByRole("button", { name: "Cancel this agent" })).toBeVisible();
  });

  it("keeps a refusal with its agent, and it can be closed", async () => {
    const user = userEvent.setup();
    const client = emptyClient({
      resume: vi.fn<AgentRunClient["resume"]>().mockResolvedValue({
        kind: "run-command-failed",
        message: "This agent has no saved session to resume.",
      }),
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [summaryEntry({ lifecycleStatus: "waiting", task: "Check the costs" })],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /^Check the costs/ }));
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no saved session");
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back to agents" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says why a finished agent's result has not reached the thread", async () => {
    const user = userEvent.setup();
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            ...summaryEntry({ lifecycleStatus: "completed", task: "Check the costs" }),
            resultHeldBecause: "The folder is not there.",
          },
        ],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /^Check the costs/ }));
    expect(screen.getByRole("region", { name: "Agent" })).toHaveTextContent(
      "Its result has not reached the thread yet, and Octant keeps trying. The folder is not there.",
    );
  });

  it.each(["running", "waiting", "failed"])(
    "offers no execution controls for a %s provider-native run",
    async (lifecycleStatus) => {
      const user = userEvent.setup();
      const client = emptyClient({
        parentSummary: vi.fn(async () => ({
          parentThreadId,
          entries: [
            {
              ...summaryEntry({ lifecycleStatus, task: "Provider child" }),
              executionKind: "provider-native",
            },
          ],
        })),
      });
      render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
      await user.click(await screen.findByRole("button", { name: /Provider child/ }));
      expect(
        screen.queryByRole("button", { name: /Cancel this subagent|Steer|Resume|Retry/ }),
      ).not.toBeInTheDocument();
    },
  );

  it("follows up a completed managed child with its existing identity and version", async () => {
    const user = userEvent.setup();
    const resume = vi.fn<AgentRunClient["resume"]>().mockResolvedValue({ kind: "run-updated" });
    const client = emptyClient({
      resume,
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [summaryEntry({ lifecycleStatus: "completed", task: "Review the migration" })],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /Review the migration/ }));
    await user.click(screen.getByRole("button", { name: "Follow up" }));
    await user.type(
      screen.getByRole("textbox", { name: "Follow-up message" }),
      "  Check recovery too.  ",
    );
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    expect(resume).toHaveBeenCalledExactlyOnceWith({
      runId,
      expectedVersion: 3,
      message: "Check recovery too.",
    });
  });

  it.each([
    { lifecycleStatus: "cancelled", executionKind: "octant-managed" },
    { lifecycleStatus: "completed", executionKind: "provider-native" },
  ])("does not offer a follow-up for $lifecycleStatus $executionKind children", async (state) => {
    const user = userEvent.setup();
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            ...summaryEntry({ lifecycleStatus: state.lifecycleStatus, task: "Read-only child" }),
            ...state,
          },
        ],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /Read-only child/ }));
    expect(screen.queryByRole("button", { name: "Follow up" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Follow-up message" })).not.toBeInTheDocument();
  });

  it("prevents duplicate follow-ups and keeps the draft when the host refuses", async () => {
    const user = userEvent.setup();
    let finish: ((result: Awaited<ReturnType<AgentRunClient["resume"]>>) => void) | undefined;
    const resume = vi.fn<AgentRunClient["resume"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const client = emptyClient({
      resume,
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [summaryEntry({ lifecycleStatus: "completed", task: "Review the migration" })],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /Review the migration/ }));
    await user.click(screen.getByRole("button", { name: "Follow up" }));
    await user.type(
      screen.getByRole("textbox", { name: "Follow-up message" }),
      "  Keep my draft.  ",
    );
    await user.dblClick(screen.getByRole("button", { name: "Send follow-up" }));
    expect(resume).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Follow-up message" })).toBeDisabled();
    await act(async () =>
      finish?.({ kind: "run-command-failed", message: "Saved session is unavailable." }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Saved session is unavailable.");
    expect(screen.getByRole("textbox", { name: "Follow-up message" })).toHaveValue(
      "  Keep my draft.  ",
    );
    expect(screen.getByRole("button", { name: "Send follow-up" })).toBeEnabled();
  });

  it("requires a message and limits follow-ups to 4096 characters", async () => {
    const user = userEvent.setup();
    const resume = vi.fn<AgentRunClient["resume"]>().mockResolvedValue({ kind: "run-updated" });
    const client = emptyClient({
      resume,
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [summaryEntry({ lifecycleStatus: "completed", task: "Review the migration" })],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
    await user.click(await screen.findByRole("button", { name: /Review the migration/ }));
    await user.click(screen.getByRole("button", { name: "Follow up" }));
    const field = screen.getByRole("textbox", { name: "Follow-up message" });
    expect(field).toHaveAttribute("maxlength", "4096");
    await user.type(field, "   ");
    expect(screen.getByRole("button", { name: "Send follow-up" })).toBeDisabled();
    expect(resume).not.toHaveBeenCalled();
    await user.clear(field);
    await user.paste("x".repeat(4096));
    await user.type(field, "y");
    expect(field).toHaveValue("x".repeat(4096));
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    expect(resume).toHaveBeenCalledExactlyOnceWith({
      runId,
      expectedVersion: 3,
      message: "x".repeat(4096),
    });
  });

  it("keeps a new child's draft separate from the previous child's pending request", async () => {
    const user = userEvent.setup();
    const secondRunId = decodeAgentRunId("33333333-3333-4333-8333-333333333333");
    let finish: ((result: Awaited<ReturnType<AgentRunClient["resume"]>>) => void) | undefined;
    const resume = vi.fn<AgentRunClient["resume"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const client = emptyClient({
      resume,
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          summaryEntry({ lifecycleStatus: "completed", task: "First child" }),
          {
            ...summaryEntry({ lifecycleStatus: "completed", task: "Second child" }),
            runId: secondRunId,
          },
        ],
      })),
    });
    const view = render(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        requestedView={{ kind: "child", runId }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Follow up" }));
    await user.type(screen.getByRole("textbox", { name: "Follow-up message" }), "First draft");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    view.rerender(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        requestedView={{ kind: "child", runId: secondRunId }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Follow up" }));
    expect(screen.getByRole("textbox", { name: "Follow-up message" })).toHaveValue("");
    await user.type(screen.getByRole("textbox", { name: "Follow-up message" }), "Second draft");
    await act(async () =>
      finish?.({ kind: "run-command-failed", message: "First child refused." }),
    );
    expect(screen.getByRole("textbox", { name: "Follow-up message" })).toHaveValue("Second draft");
    expect(screen.queryByText("First child refused.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send follow-up" })).toBeEnabled();
  });

  it.each(["waiting", "interrupted"])(
    "resumes a %s child without a follow-up message",
    async (lifecycleStatus) => {
      const user = userEvent.setup();
      const resume = vi.fn<AgentRunClient["resume"]>().mockResolvedValue({ kind: "run-updated" });
      const client = emptyClient({
        resume,
        parentSummary: vi.fn(async () => ({
          parentThreadId,
          entries: [summaryEntry({ lifecycleStatus, task: "Resume this child" })],
        })),
      });
      render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);
      await user.click(await screen.findByRole("button", { name: /^Resume this child/ }));
      expect(screen.queryByRole("button", { name: "Follow up" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Resume" }));
      expect(resume).toHaveBeenCalledExactlyOnceWith({ runId, expectedVersion: 3 });
    },
  );

  it("offers no way to start a subagent by hand; only the thread's agent starts one", async () => {
    render(<AgentRunHierarchy client={emptyClient()} parentThreadId={parentThreadId} />);
    await screen.findByText("No agents yet");
    expect(screen.queryByRole("form", { name: "Create subagent" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(/They appear here when the thread hands off part of its work/),
    ).toBeVisible();
  });

  it("opens a finished subagent and marks it reviewed at the version the host reported", async () => {
    const user = userEvent.setup();
    const acknowledge = vi.fn(async () => ({
      kind: "run-updated" as const,
      run: {} as never,
    }));
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            runId,
            requestId: "request-1",
            parentThreadId,
            role: "review",
            task: "Verify the packaged child",
            lifecycleStatus: "completed",
            executionKind: "provider-native",
            usageQuality: "provider-reported",
            resultAcknowledgement: {
              required: true,
              acknowledged: false,
              followUpReason: "unacknowledged-child-result",
            },
            version: 2,
            updatedAt: "2026-08-01T15:01:00.000Z",
          },
        ],
      })),
      acknowledge,
    });

    render(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        creationPosture="automatic"
      />,
    );
    await user.click(await screen.findByRole("button", { name: /^Verify the packaged child/ }));
    await user.click(screen.getByRole("button", { name: "Mark reviewed" }));

    expect(acknowledge).toHaveBeenCalledWith({ runId, expectedVersion: 2 });
  });

  it("shows a child that finishes while the panel is open without the person clicking anything", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const child = (lifecycleStatus: "starting" | "completed") => ({
        parentThreadId,
        entries: [
          {
            runId,
            requestId: "request-1",
            parentThreadId,
            role: "review",
            task: "Say hello",
            lifecycleStatus,
            executionKind: "octant-managed",
            usageQuality: "provider-reported",
            resultAcknowledgement: { required: false, acknowledged: false },
            version: lifecycleStatus === "starting" ? 2 : 4,
            updatedAt: "2026-08-01T15:01:00.000Z",
          },
        ],
      });
      const parentSummary = vi
        .fn()
        .mockResolvedValueOnce(child("starting"))
        .mockResolvedValue(child("completed"));
      render(
        <AgentRunHierarchy
          client={emptyClient({ parentSummary: parentSummary as never })}
          parentThreadId={parentThreadId}
          creationPosture="automatic"
        />,
      );
      await waitFor(() => expect(screen.getByText("1 working")).toBeVisible());

      await vi.advanceTimersByTimeAsync(2_000);

      await waitFor(() => expect(screen.getByText("1 finished")).toBeVisible());
      expect(screen.queryByRole("region", { name: "Working" })).not.toBeInTheDocument();
      // Settled children stop the panel from asking again.
      const calls = parentSummary.mock.calls.length;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(parentSummary).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a newly started child when an older, slower read answers last", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const secondRunId = decodeAgentRunId("33333333-3333-4333-8333-333333333333");
      const child = (id: typeof runId, lifecycleStatus: "starting" | "completed") => ({
        runId: id,
        requestId: `request-${String(id)}`,
        parentThreadId,
        role: "review",
        task: `Task ${String(id)}`,
        lifecycleStatus,
        executionKind: "octant-managed",
        usageQuality: "provider-reported",
        resultAcknowledgement: { required: false, acknowledged: false },
        version: 2,
        updatedAt: "2026-08-01T15:01:00.000Z",
      });
      const reads: Array<(value: unknown) => void> = [];
      const parentSummary = vi
        .fn()
        .mockResolvedValueOnce({ parentThreadId, entries: [child(runId, "starting")] })
        .mockImplementation(() => new Promise((resolve) => reads.push(resolve)));
      render(
        <AgentRunHierarchy
          client={emptyClient({ parentSummary: parentSummary as never })}
          parentThreadId={parentThreadId}
          creationPosture="automatic"
        />,
      );
      await waitFor(() => expect(screen.getByText("1 working")).toBeVisible());

      // Two beats go out before either answers.
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(reads).toHaveLength(2);
      // The newer read sees a second child; the older one answers after it.
      reads[1]?.({
        parentThreadId,
        entries: [child(runId, "starting"), child(secondRunId, "starting")],
      });
      await waitFor(() => expect(screen.getByText("2 working")).toBeVisible());
      reads[0]?.({ parentThreadId, entries: [child(runId, "completed")] });
      await act(() => vi.advanceTimersByTimeAsync(50));

      expect(screen.getByText("2 working")).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says subagents are turned off when the posture is Off", async () => {
    const client = emptyClient();
    render(
      <AgentRunHierarchy client={client} parentThreadId={parentThreadId} creationPosture="off" />,
    );
    // The loading state has a heading too, so wait for the words themselves.
    expect(await screen.findAllByText("Agents are turned off")).not.toHaveLength(0);
    expect(screen.getByText("Turn them on in Settings.")).toBeVisible();
  });

  it("cancels a working subagent from its page", async () => {
    const user = userEvent.setup();
    const cancel = vi.fn(async () => ({
      results: [{ kind: "run-updated" as const, run: { id: runId, lifecycleStatus: "cancelled" } }],
    }));
    const parentSummary = vi.fn(async () => ({
      parentThreadId,
      entries: [
        {
          runId,
          requestId: "request-1",
          parentThreadId,
          role: "research",
          task: "Draft the release notes",
          lifecycleStatus: "running",
          executionKind: "octant-managed",
          usageQuality: "provider-reported",
          resultAcknowledgement: { required: false, acknowledged: false },
          version: 1,
          updatedAt: "2026-08-01T15:01:00.000Z",
        },
      ],
    }));
    const client = emptyClient({ cancel, parentSummary });
    render(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        creationPosture="automatic"
      />,
    );
    await user.click(await screen.findByRole("button", { name: /^Draft the release notes/ }));
    await user.click(screen.getByRole("button", { name: "Cancel this agent" }));

    expect(cancel).toHaveBeenCalledWith({ runId, scope: "subtree" });
    await waitFor(() => expect(parentSummary).toHaveBeenCalledTimes(2));
  });

  it("steers a running subagent from its page at the version the host reported", async () => {
    const user = userEvent.setup();
    let deliver: (() => void) | undefined;
    const steer = vi.fn(
      () =>
        new Promise<{ readonly kind: "run-updated"; readonly run: never }>((resolve) => {
          deliver = () => resolve({ kind: "run-updated", run: {} as never });
        }),
    );
    const client = emptyClient({
      steer,
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            runId,
            requestId: "request-1",
            parentThreadId,
            role: "research",
            task: "Draft the release notes",
            lifecycleStatus: "running",
            executionKind: "octant-managed",
            usageQuality: "provider-reported",
            resultAcknowledgement: { required: false, acknowledged: false },
            version: 3,
            updatedAt: "2026-08-01T15:01:00.000Z",
          },
        ],
      })),
    });
    render(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        creationPosture="automatic"
      />,
    );
    await user.click(await screen.findByRole("button", { name: /^Draft the release notes/ }));
    await user.click(screen.getByRole("button", { name: "Steer Draft the release notes" }));
    await user.type(screen.getByLabelText("Steering instruction"), "Stay on the failing test.");
    await user.click(screen.getByRole("button", { name: "Send steering" }));
    expect(steer).toHaveBeenCalledWith({
      runId,
      expectedVersion: 3,
      message: "Stay on the failing test.",
    });
    // The host answers only once the child has taken the note at its next step.
    // The form closes on send, so the page says the note is on its way, then that it landed.
    expect(
      await screen.findByText("Sending your note. The agent reads it at its next step."),
    ).toBeVisible();
    act(() => deliver?.());
    expect(await screen.findByText("Steering note delivered.")).toBeVisible();
  });

  it("lets only the latest steering note set the status when two are in flight", async () => {
    const user = userEvent.setup();
    const answers: Array<(result: { kind: "run-updated"; run: never }) => void> = [];
    const steer = vi.fn(
      () =>
        new Promise<{ readonly kind: "run-updated"; readonly run: never }>((resolve) => {
          answers.push(resolve);
        }),
    );
    const client = emptyClient({
      steer,
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            runId,
            requestId: "request-1",
            parentThreadId,
            role: "research",
            task: "Draft the release notes",
            lifecycleStatus: "running",
            executionKind: "octant-managed",
            usageQuality: "provider-reported",
            resultAcknowledgement: { required: false, acknowledged: false },
            version: 3,
            updatedAt: "2026-08-01T15:01:00.000Z",
          },
        ],
      })),
    });
    render(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        creationPosture="automatic"
      />,
    );
    await user.click(await screen.findByRole("button", { name: /^Draft the release notes/ }));
    for (const note of ["First note.", "Second note."]) {
      await user.click(screen.getByRole("button", { name: "Steer Draft the release notes" }));
      await user.type(screen.getByLabelText("Steering instruction"), note);
      await user.click(screen.getByRole("button", { name: "Send steering" }));
    }
    expect(steer).toHaveBeenCalledTimes(2);

    // The older note is taken first. The newer one has not been, so the page
    // must not say delivered.
    act(() => answers[0]?.({ kind: "run-updated", run: {} as never }));
    await waitFor(() => expect(screen.queryByText("Steering note delivered.")).toBeNull());
    expect(
      screen.getByText("Sending your note. The agent reads it at its next step."),
    ).toBeVisible();

    act(() => answers[1]?.({ kind: "run-updated", run: {} as never }));
    expect(await screen.findByText("Steering note delivered.")).toBeVisible();
  });

  it("says why a steering note was refused and does not claim it was sent", async () => {
    const user = userEvent.setup();
    const steer = vi.fn(async () => ({
      kind: "run-command-failed" as const,
      reason: "unsupported-transition" as const,
      message: "This provider cannot take a steering note.",
    }));
    const client = emptyClient({
      steer: steer as never,
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            runId,
            requestId: "request-1",
            parentThreadId,
            role: "research",
            task: "Draft the release notes",
            lifecycleStatus: "running",
            executionKind: "octant-managed",
            usageQuality: "provider-reported",
            resultAcknowledgement: { required: false, acknowledged: false },
            version: 3,
            updatedAt: "2026-08-01T15:01:00.000Z",
          },
        ],
      })),
    });
    render(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        creationPosture="automatic"
      />,
    );
    await user.click(await screen.findByRole("button", { name: /^Draft the release notes/ }));
    await user.click(screen.getByRole("button", { name: "Steer Draft the release notes" }));
    await user.type(screen.getByLabelText("Steering instruction"), "Stay on the failing test.");
    await user.click(screen.getByRole("button", { name: "Send steering" }));
    expect(await screen.findByText("This provider cannot take a steering note.")).toBeVisible();
    expect(screen.queryByText(/Steering note delivered/)).toBeNull();
  });

  it("fetches the server-authoritative posture from an injected settings client", async () => {
    const settingsClient: AgentRunSettingsClient = {
      current: vi.fn(async () => ({
        creationPosture: "automatic" as const,
        version: 3 as never,
        updatedAt: "2026-08-01T15:00:00.000Z" as never,
      })),
      update: vi.fn() as never,
    };
    const client = emptyClient();
    render(
      <AgentRunHierarchy
        client={client}
        parentThreadId={parentThreadId}
        creationPosture="off"
        settingsClient={settingsClient}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(/They appear here when the thread hands off/)).toBeVisible(),
    );
    expect(screen.queryByText("Agents are turned off")).not.toBeInTheDocument();
    expect(settingsClient.current).toHaveBeenCalled();
  });

  it("goes from the list to a subagent's page and back", async () => {
    const user = userEvent.setup();
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [summaryEntry({ lifecycleStatus: "running", task: "Trace the flaky test" })],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);

    await user.click(await screen.findByRole("button", { name: /^Trace the flaky test/ }));
    const page = screen.getByRole("region", { name: "Agent" });
    expect(within(page).getByRole("heading", { name: "Trace the flaky test" })).toBeVisible();
    expect(client.conversation).toHaveBeenCalledWith(runId);

    await user.click(screen.getByRole("button", { name: "Back to agents" }));
    expect(screen.queryByRole("region", { name: "Agent" })).not.toBeInTheDocument();
    expect(screen.getByText("1 working")).toBeVisible();
  });

  it("opens a subagent from the graph, says what it runs after, and goes back to the graph", async () => {
    const user = userEvent.setup();
    const earlier = decodeAgentRunId("33333333-3333-4333-8333-333333333333");
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          {
            ...summaryEntry({ lifecycleStatus: "running", task: "Color tokens" }),
            runId: earlier,
            createdAt: "2026-08-01T15:00:00.000Z",
          },
          {
            ...summaryEntry({ lifecycleStatus: "waiting", task: "Contrast check" }),
            recoveryReason: "waiting-on-dependencies",
            dependsOn: [earlier],
            createdAt: "2026-08-01T15:00:30.000Z",
          },
        ],
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);

    await user.click(await screen.findByRole("button", { name: "Graph" }));
    const graph = screen.getByRole("group", { name: "Agent graph" });
    await user.click(within(graph).getByRole("button", { name: /Contrast check/ }));

    const page = screen.getByRole("region", { name: "Agent" });
    expect(page).toHaveTextContent("Runs after Color tokens");
    expect(page).toHaveTextContent("Starts when the runs it comes after finish.");

    await user.click(screen.getByRole("button", { name: "Back to agents" }));

    expect(screen.getByRole("group", { name: "Agent graph" })).toBeInTheDocument();
  });

  describe("on a coordinator", () => {
    const workerThreadId = "44444444-4444-4444-8444-444444444444";
    const workers = [
      { threadId: workerThreadId, title: "Add dark mode", state: "working" as const },
    ];
    const graphFor = (coordinatorThreadId: string) => ({
      coordinatorThreadId,
      workers: [
        {
          threadId: workerThreadId,
          runs: [
            {
              runId,
              role: "implementation",
              task: "Color tokens",
              lifecycleStatus: "running",
              executionKind: "octant-managed",
              route: {
                requestedProviderInstanceId: "provider-a",
                requestedModelId: "gpt-6-astra",
                executionProviderInstanceId: "provider-a",
                executionModelId: "gpt-6-astra",
                poolDerived: false,
              },
              createdAt: "2026-08-01T15:00:00.000Z",
              updatedAt: "2026-08-01T15:01:00.000Z",
            },
          ],
          runsTruncated: false,
        },
      ],
      workersTruncated: false,
    });

    it("reads its workers' subagents from the host and draws them under each worker", async () => {
      const user = userEvent.setup();
      const onOpenWorker = vi.fn();
      const coordinatorGraph = vi.fn(async () => graphFor(String(parentThreadId)) as never);
      render(
        <AgentRunHierarchy
          client={emptyClient({ coordinatorGraph })}
          onOpenWorker={onOpenWorker}
          parentThreadId={parentThreadId}
          workers={workers}
        />,
      );

      expect(await screen.findByRole("button", { name: /Add dark mode/ })).toHaveTextContent(
        "Working · 1 agent · 1 working",
      );
      expect(coordinatorGraph).toHaveBeenCalledWith(String(parentThreadId));

      await user.click(screen.getByRole("button", { name: "Graph" }));
      const graph = screen.getByRole("group", { name: "Agents of Add dark mode" });
      await user.click(within(graph).getByRole("button", { name: /Color tokens/ }));

      expect(onOpenWorker).toHaveBeenCalledWith(workerThreadId);
      // A worker's subagent has no page here: its conversation is never asked for.
      expect(screen.queryByRole("region", { name: "Agent" })).not.toBeInTheDocument();
    });

    it("says the answer is partial when the host read only the most recently changed workers", async () => {
      const older = { threadId: "66666666-6666-4666-8666-666666666666", title: "An older worker" };
      const coordinatorGraph = vi.fn(
        async () => ({ ...graphFor(String(parentThreadId)), workersTruncated: true }) as never,
      );
      render(
        <AgentRunHierarchy
          client={emptyClient({ coordinatorGraph })}
          parentThreadId={parentThreadId}
          workers={[...workers, { ...older, state: "settled" as const }]}
        />,
      );

      const section = await screen.findByRole("region", { name: "Workers" });
      // The older worker's row shows no count, which alone would read as
      // "handed off nothing"; the section says its subagents were not read.
      expect(
        await within(section).findByText(
          "Agents are shown for the most recently changed workers only.",
        ),
      ).toBeVisible();
      expect(within(section).getByRole("button", { name: /An older worker/ })).toHaveTextContent(
        "Settled",
      );
    });

    it("asks the host for nothing on a thread with no workers", async () => {
      const coordinatorGraph = vi.fn(async () => graphFor(String(parentThreadId)) as never);
      render(
        <AgentRunHierarchy
          client={emptyClient({ coordinatorGraph })}
          parentThreadId={parentThreadId}
        />,
      );

      await screen.findByRole("status");
      expect(coordinatorGraph).not.toHaveBeenCalled();
      expect(screen.queryByRole("region", { name: "Workers" })).not.toBeInTheDocument();
    });

    it("keeps the workers listed and says their subagents are unreadable when the host refuses", async () => {
      const coordinatorGraph = vi.fn(async () => {
        throw new Error("403");
      });
      render(
        <AgentRunHierarchy
          client={emptyClient({ coordinatorGraph })}
          parentThreadId={parentThreadId}
          workers={workers}
        />,
      );

      const section = await screen.findByRole("region", { name: "Workers" });
      expect(
        await within(section).findByText("This window cannot read the workers' agents."),
      ).toBeVisible();
      expect(within(section).getByRole("button", { name: /Add dark mode/ })).toHaveTextContent(
        "Working",
      );
    });

    it("ignores an answer about another coordinator", async () => {
      const coordinatorGraph = vi.fn(
        async () => graphFor("55555555-5555-4555-8555-555555555555") as never,
      );
      render(
        <AgentRunHierarchy
          client={emptyClient({ coordinatorGraph })}
          parentThreadId={parentThreadId}
          workers={workers}
        />,
      );

      const row = await screen.findByRole("button", { name: /Add dark mode/ });
      await waitFor(() => expect(coordinatorGraph).toHaveBeenCalled());
      expect(row).not.toHaveTextContent("subagent");
    });
  });

  it("answers with the retained reply when the live conversation is gone after completion", async () => {
    const user = userEvent.setup();
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [
          summaryEntry({
            lifecycleStatus: "completed",
            task: "Summarize the release",
            result: {
              reference: "result-1",
              text: "The release **ships** Friday.",
              truncated: true,
            },
          }),
        ],
      })),
      conversation: vi.fn(async () => ({
        runId,
        parentThreadId,
        executionKind: "octant-managed" as const,
        modelId: "test-model" as never,
        lifecycleStatus: "completed" as const,
        status: "unavailable" as const,
        entries: [],
        truncated: false,
        inputManifest: {
          version: 1 as const,
          purpose: "child-delegation" as const,
          items: [
            {
              status: "included" as const,
              input: {
                source: {
                  mode: "chat" as const,
                  threadId: String(parentThreadId),
                  attachmentId: "77777777-7777-4777-8777-777777777777",
                },
                displayName: "Original report.pdf",
                mediaType: "application/pdf",
                byteLength: 4,
                digest: "a".repeat(64),
              },
            },
          ],
        },
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);

    await user.click(await screen.findByRole("button", { name: /Summarize the release/ }));

    const conversation = screen.getByRole("log", { name: "Agent conversation" });
    await waitFor(() => expect(within(conversation).getByText("ships")).toBeVisible());
    expect(within(conversation).getByText("ships").tagName).toBe("STRONG");
    expect(conversation).toHaveTextContent("The reply was truncated.");
    expect(within(conversation).getByLabelText("Original inputs")).toHaveTextContent(
      "Original report.pdf · application/pdf · 4 bytes · Included",
    );
  });

  it("reads a streamed reply as one message, not one paragraph per piece", async () => {
    const user = userEvent.setup();
    const occurredAt = "2026-09-26T19:00:35.000Z" as never;
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [summaryEntry({ lifecycleStatus: "completed", task: "Say hello" })],
      })),
      conversation: vi.fn(async () => ({
        runId,
        parentThreadId,
        executionKind: "octant-managed" as const,
        modelId: "test-model" as never,
        lifecycleStatus: "completed" as const,
        status: "complete" as const,
        entries: ["Hello", ",", " Henrik", "!"].map((text, index) => ({
          sequence: index + 1,
          kind: "assistant" as const,
          text,
          occurredAt,
        })),
        truncated: false,
      })),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);

    await user.click(await screen.findByRole("button", { name: /Say hello/ }));

    const conversation = screen.getByRole("log", { name: "Agent conversation" });
    await waitFor(() => expect(within(conversation).getByText("Hello, Henrik!")).toBeVisible());
  });

  it("says plainly when a finished subagent left nothing to read", async () => {
    const user = userEvent.setup();
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [summaryEntry({ lifecycleStatus: "failed", task: "Probe the cache" })],
      })),
      conversation: vi.fn(async () => {
        throw new Error("gone");
      }),
    });
    render(<AgentRunHierarchy client={client} parentThreadId={parentThreadId} />);

    await user.click(await screen.findByRole("button", { name: /Probe the cache/ }));

    await waitFor(() =>
      expect(screen.getByRole("log", { name: "Agent conversation" })).toHaveTextContent(
        "This agent left no reply to show.",
      ),
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Cancel this agent" })).not.toBeInTheDocument();
  });

  it("stays on the subagent another surface asked for, even when the tool remounts, until the reader goes back", async () => {
    const user = userEvent.setup();
    const onRequestedViewHandled = vi.fn();
    const client = emptyClient({
      parentSummary: vi.fn(async () => ({
        parentThreadId,
        entries: [summaryEntry({ lifecycleStatus: "running", task: "Trace the flaky test" })],
      })),
    });
    const tool = () => (
      <AgentRunHierarchy
        client={client}
        onRequestedViewHandled={onRequestedViewHandled}
        parentThreadId={parentThreadId}
        requestedView={{ kind: "child", runId: String(runId) }}
      />
    );
    const first = render(tool());
    expect(await screen.findByRole("region", { name: "Agent" })).toBeVisible();
    // The dock re-keys the tool body once the new tab has its id.
    first.unmount();
    render(tool());
    expect(await screen.findByRole("region", { name: "Agent" })).toBeVisible();
    expect(onRequestedViewHandled).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Back to agents" }));
    expect(onRequestedViewHandled).toHaveBeenCalledTimes(1);
  });
});
