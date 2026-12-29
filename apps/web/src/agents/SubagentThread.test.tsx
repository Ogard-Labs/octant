import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { AgentRunConversationEntry } from "@octant/contracts";
import { decodeAgentRunId, decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import type { ChildRunInteractionsClient } from "./ChildRunRequests";
import { noticePill } from "../composer/composerNotices.test-support";
import { SubagentThread } from "./SubagentThread";

const parentThreadId = decodeAgentRunParentThreadId("11111111-1111-4111-8111-111111111111");
const runId = decodeAgentRunId("22222222-2222-4222-8222-222222222222");
const at = "2026-11-26T10:00:00.000Z" as AgentRunConversationEntry["occurredAt"];

function client(
  lifecycleStatus: string,
  options: {
    readonly executionKind?: string;
    readonly entries?: ReadonlyArray<AgentRunConversationEntry>;
  } = {},
): AgentRunClient {
  const executionKind = options.executionKind ?? "octant-managed";
  return {
    center: vi.fn(async () => ({ items: [] })),
    conversation: vi.fn(async () => ({
      runId,
      parentThreadId,
      executionKind: executionKind as never,
      modelId: "test-model" as never,
      lifecycleStatus: lifecycleStatus as never,
      status: "live" as const,
      entries: options.entries ?? [],
      truncated: false,
    })),
    parentSummary: vi.fn(async () => ({
      parentThreadId,
      entries: [
        {
          runId,
          requestId: "request-1",
          parentThreadId,
          role: "research",
          task: "Find the flaky test",
          lifecycleStatus,
          executionKind,
          usageQuality: "provider-reported",
          resultAcknowledgement: { required: false, acknowledged: false },
          version: 3,
          updatedAt: "2026-11-26T10:01:00.000Z",
        },
      ],
    })),
    acknowledge: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    cancel: vi.fn(async () => ({ results: [] })),
    steer: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    retry: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    resume: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    usageResume: vi.fn(async () => ({ kind: "run-updated" as const, run: {} as never })),
    snapshotCanvas: vi.fn(),
  } as unknown as AgentRunClient;
}

function view(runs: AgentRunClient, onOpenParent = vi.fn()) {
  render(
    <SubagentThread
      client={runs}
      onOpenParent={onOpenParent}
      parentThreadId={parentThreadId}
      parentTitle="Fix the release build"
      runId={String(runId)}
      title="Find the flaky test"
    />,
  );
  return onOpenParent;
}

describe("SubagentThread", () => {
  it("opens headed Subagent of its thread, which leads back there", async () => {
    const onOpenParent = view(client("running"));
    expect(await screen.findByRole("heading", { name: "Find the flaky test" })).toBeVisible();
    expect(screen.getByText("Agent of")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Fix the release build" }));
    expect(onOpenParent).toHaveBeenCalledOnce();
  });

  it("shows the brief, its replies and the tool steps it took", async () => {
    view(
      client("running", {
        entries: [
          { sequence: 1, kind: "assistant", text: "Running the tests.", occurredAt: at },
          {
            sequence: 2,
            kind: "tool",
            text: "bun run test",
            occurredAt: at,
            tool: {
              toolCallId: "call-1",
              toolName: "Bash",
              state: "started",
              summary: "bun run test",
            },
          },
        ],
      }),
    );
    expect(
      await screen.findByRole("article", { name: "The brief it was given" }),
    ).toHaveTextContent("Find the flaky test");
    expect(await screen.findByText("Running the tests.")).toBeVisible();
    // The step's line sits in its activity row, folded as in any thread.
    expect((await screen.findAllByText(/bun run test/)).length).toBeGreaterThan(0);
  });

  it("steers a running subagent with what is typed in its composer", async () => {
    const runs = client("running");
    view(runs);
    const field = await screen.findByRole("textbox", { name: "Steering note" });
    await userEvent.type(field, "Skip the docs{Enter}");
    await waitFor(() =>
      expect(runs.steer).toHaveBeenCalledWith(
        expect.objectContaining({ runId, message: "Skip the docs", expectedVersion: 3 }),
      ),
    );
  });

  it("continues a finished subagent with the typed message", async () => {
    const runs = client("completed");
    view(runs);
    const field = await screen.findByRole("textbox", { name: "Message to continue it" });
    await userEvent.type(field, "Now fix it{Enter}");
    await waitFor(() =>
      expect(runs.resume).toHaveBeenCalledWith(
        expect.objectContaining({ runId, message: "Now fix it", expectedVersion: 3 }),
      ),
    );
    expect(runs.steer).not.toHaveBeenCalled();
  });

  it("reads the conversation again once a continued subagent works again", async () => {
    let status = "completed";
    const runs = client("completed");
    const summary = runs.parentSummary as ReturnType<typeof vi.fn>;
    const first = await (
      summary.getMockImplementation() as () => Promise<{
        readonly entries: ReadonlyArray<Record<string, unknown>>;
      }>
    )();
    summary.mockImplementation(async () => ({
      ...first,
      parentThreadId,
      entries: first.entries.map((entry) => ({ ...entry, lifecycleStatus: status })),
    }));
    (runs.resume as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      status = "running";
      return { kind: "run-updated" as const, run: {} as never };
    });
    view(runs);
    const field = await screen.findByRole("textbox", { name: "Message to continue it" });
    await waitFor(() => expect(runs.conversation).toHaveBeenCalledTimes(1));
    await userEvent.type(field, "Now fix it{Enter}");
    await waitFor(() => expect(runs.conversation).toHaveBeenCalledTimes(2));
  });

  it("reads the conversation again when a queued subagent starts running", async () => {
    let status = "queued";
    const runs = client("queued");
    const summary = runs.parentSummary as ReturnType<typeof vi.fn>;
    const first = await (
      summary.getMockImplementation() as () => Promise<{
        readonly entries: ReadonlyArray<Record<string, unknown>>;
      }>
    )();
    summary.mockImplementation(async () => ({
      ...first,
      parentThreadId,
      entries: first.entries.map((entry) => ({ ...entry, lifecycleStatus: status })),
    }));
    view(runs);
    await waitFor(() => expect(runs.conversation).toHaveBeenCalledTimes(1));
    status = "running";
    // The tab rereads its run every two seconds while it is active.
    await waitFor(() => expect(runs.conversation).toHaveBeenCalledTimes(2), { timeout: 4_000 });
  });

  it("continues a waiting subagent instead of steering its parked session", async () => {
    const runs = client("waiting");
    view(runs);
    const field = await screen.findByRole("textbox", { name: "Message to continue it" });
    await userEvent.type(field, "Go on{Enter}");
    await waitFor(() =>
      expect(runs.resume).toHaveBeenCalledWith(expect.objectContaining({ message: "Go on" })),
    );
    expect(runs.steer).not.toHaveBeenCalled();
  });

  it("takes no message for a subagent still waiting to start, so nothing sent is lost", async () => {
    const runs = client("waiting");
    const summary = runs.parentSummary as ReturnType<typeof vi.fn>;
    const first = await (
      summary.getMockImplementation() as () => Promise<{
        readonly entries: ReadonlyArray<Record<string, unknown>>;
      }>
    )();
    summary.mockImplementation(async () => ({
      ...first,
      parentThreadId,
      entries: first.entries.map((entry) => ({
        ...entry,
        // The host's own verdict, which also covers a provider-slot wait whose
        // reason text alone says nothing reliable.
        recoveryReason: "Waiting for a free request slot",
        heldBeforeStart: true,
      })),
    }));
    view(runs);
    const field = await screen.findByRole("textbox");
    expect(field).toHaveAttribute("aria-disabled", "true");
    expect(runs.resume).not.toHaveBeenCalled();
    // Nobody else starts it, so the way on stands where the page says it is held.
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(runs.resume).toHaveBeenCalledExactlyOnceWith({ runId, expectedVersion: 3 });
  });

  it("offers Retry for an interrupted subagent, as the Agents page does", async () => {
    view(client("interrupted"));
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(noticePill()).toContainElement(retry);
    expect(noticePill()).toHaveTextContent("This agent stopped");
  });

  it("opens a subagent the provider runs read-only, with no composer", async () => {
    view(client("running", { executionKind: "provider-native" }));
    expect(
      await screen.findByText("Runs inside the provider. Octant can read it but not steer it."),
    ).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    // The same pill as a composer's, standing alone at the thread's foot.
    expect(noticePill().parentElement).toHaveClass("composer-notices--alone");
  });

  it("says on the quiet line of a read-only subagent that its stream is read again", async () => {
    const runs = client("running", { executionKind: "provider-native" });
    // The stream ends before the run does, so it is read again by itself.
    runs.subscribeConversation = async function* () {
      yield {
        kind: "snapshot",
        runId,
        parentThreadId,
        executionKind: "provider-native",
        modelId: "test-model" as never,
        lifecycleStatus: "running",
        status: "live",
        entries: [],
        truncated: false,
      };
    };
    view(runs);
    const line = await screen.findByText("Reconnecting. Showing what it reported so far.");
    expect(line).toHaveClass("composer-progress__line");
    expect(line.closest("[role=status]")).not.toBeNull();
    expect(line.closest(".thread-pill")).toBeNull();
    expect(noticePill()).toHaveTextContent("Runs inside the provider.");
  });

  it("says in its pill that a note was refused and keeps what was typed", async () => {
    const runs = client("running");
    vi.mocked(runs.steer).mockRejectedValueOnce(new Error("offline"));
    view(runs);
    const field = await screen.findByRole("textbox", { name: "Steering note" });
    // Docked at the thread's foot at every composer's width.
    expect(field.closest(".composer")).toHaveClass("thread-composer");
    await userEvent.type(field, "Skip the docs{Enter}");
    await waitFor(() => expect(noticePill()).toHaveAttribute("data-tone", "danger"));
    expect(field).toHaveTextContent("Skip the docs");
  });
});

describe("a subagent waiting on its person", () => {
  it("shows the helper's waiting question in its own thread and answers it there", async () => {
    const question = {
      id: "question-1",
      status: "pending",
      source: { runId, providerInstanceId: "worker-account", modelId: "large" },
      prompt: "Which branch should I rebase onto?",
      options: ["main", "release"],
    };
    // Another helper's question under the same parent is not this thread's card.
    const sibling = {
      ...question,
      id: "question-2",
      prompt: "Someone else's question",
      source: { ...question.source, runId: "33333333-3333-4333-8333-333333333333" },
    };
    let questions = [question, sibling];
    const requests: ChildRunInteractionsClient = {
      session: vi.fn(async () => ({ session: { status: "running" }, questions }) as never),
      decideApproval: vi.fn(),
      answerQuestion: vi.fn(async () => {
        questions = [sibling];
        return {
          kind: "question-answered",
          question: { ...question, status: "answered" },
        } as never;
      }),
    };
    render(
      <SubagentThread
        client={client("running")}
        parentThreadId={parentThreadId}
        parentTitle="Fix the release build"
        requests={requests}
        runId={String(runId)}
        title="Find the flaky test"
      />,
    );

    const asked = await screen.findByText("Which branch should I rebase onto?");
    expect(asked).toBeVisible();
    // It stands in the one stack every thread has, at its width, and folds there.
    expect(asked.closest(".ask-stack.thread-pending-requests")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Fold this request" })).toBeVisible();
    expect(screen.queryByText("Someone else's question")).not.toBeInTheDocument();
    // The header and the composer say the same as the card: it waits on the person.
    const heading = screen.getByRole("heading", { name: "Find the flaky test" });
    const headerElement = heading.closest("header");
    if (headerElement === null) throw new Error("The helper thread has no header");
    const header = within(headerElement);
    expect(header.getByText("Needs you")).toBeVisible();
    expect(header.queryByText("Working")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Answer above, or reply")).toBeVisible();
    await userEvent.click(screen.getByRole("radio", { name: "release" }));
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));

    // Answered on the parent thread's pending request: the same one its stack shows.
    expect(requests.answerQuestion).toHaveBeenCalledExactlyOnceWith(String(parentThreadId), {
      questionId: "question-1",
      answer: "release",
    });
    await waitFor(() =>
      expect(screen.queryByText("Which branch should I rebase onto?")).not.toBeInTheDocument(),
    );
    expect(header.getByText("Working")).toBeVisible();
    expect(screen.getByPlaceholderText("Steer it while it works")).toBeVisible();
  });
});
