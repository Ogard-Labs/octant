import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadConnectionLostContext } from "../transcript/ThreadConnectionNotice";
import type { CodeThreadControllers } from "./codeThreadControllers";
import type { CoordinatorWorkerRequestSource } from "./CoordinatorWorkerRequests";
import type { CodeController } from "./useCodeController";
import { WorkerEscalationCards } from "./WorkerEscalationCards";

const threadId = "worker-1" as never;

function question(
  requestId: string,
  text: string,
  overrides: Record<string, unknown> = {},
): ThreadPendingRequest {
  return {
    mode: "code",
    kind: "question",
    projectId: "project-code",
    threadId,
    threadTitle: "Tidy the address book",
    text,
    options: [{ label: "Drop it" }, { label: "Keep it" }],
    requestedAt: "2026-12-26T10:00:00.000Z",
    answer: { threadId, checkoutId: "checkout-1", requestId },
    ...overrides,
  } as unknown as ThreadPendingRequest;
}

const escalation = question("escalation-1", "Drop the staging table?");

/** The thread's own controller, reduced to the questions its turn asks. */
function thread(...requestIds: ReadonlyArray<string>) {
  const asking = (ids: ReadonlyArray<string>) =>
    ({
      providerRequests: ids.map((requestId) => ({ kind: "input", requestId })),
    }) as unknown as CodeController;
  let shown = asking(requestIds);
  const listeners = new Set<() => void>();
  const controllers = {
    shown: () => shown,
    subscribeThread: (_threadId: unknown, listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as CodeThreadControllers;
  return {
    controllers,
    asks: (...ids: ReadonlyArray<string>) => {
      shown = asking(ids);
      for (const listener of listeners) listener();
    },
  };
}

function source(
  requests: ReadonlyArray<ThreadPendingRequest>,
  outcome: Record<string, unknown> = { kind: "provider-turn-state", state: "running" },
) {
  const waiting = [...requests];
  const executeOperation = vi.fn(async () => {
    if (outcome["kind"] === "provider-turn-state") waiting.shift();
    return outcome;
  });
  const putEvidence = vi.fn(async () => ({ contentId: "evidence-1" }));
  return {
    executeOperation,
    putEvidence,
    source: {
      pendingRequestClient: {
        list: vi.fn(async () => ({ requests: [...waiting], truncated: false })),
      },
      answerClients: { codeClient: { executeOperation, putEvidence } } as never,
      feedRevision: 0,
      settings: {},
      workspace: {},
      modes: ["code"],
    } satisfies CoordinatorWorkerRequestSource,
  };
}

describe("what a worker asked, in its own thread", () => {
  it("shows the question and its options, and sends the answer to the worker", async () => {
    const user = userEvent.setup();
    const {
      source: requests,
      executeOperation,
      putEvidence,
    } = source([
      escalation,
      question("elsewhere", "Another worker's question?", {
        threadId: "worker-2",
        answer: { threadId: "worker-2", checkoutId: "checkout-2", requestId: "elsewhere" },
      }),
    ]);
    render(
      <WorkerEscalationCards
        controllers={thread().controllers}
        source={requests}
        threadId={threadId}
      />,
    );
    expect(await screen.findByText("Drop the staging table?")).toBeInTheDocument();
    expect(screen.queryByText("Another worker's question?")).toBeNull();
    await user.click(screen.getByRole("radio", { name: /Keep it/ }));
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(putEvidence).toHaveBeenCalledExactlyOnceWith(threadId, "Keep it");
    expect(executeOperation).toHaveBeenCalledExactlyOnceWith({
      kind: "answer-provider-input",
      operationId: expect.any(String),
      threadId,
      checkoutId: "checkout-1",
      requestId: "escalation-1",
      response: { contentId: "evidence-1" },
    });
    await waitFor(() => expect(screen.queryByText("Drop the staging table?")).toBeNull());
  });

  it("takes an answer no option covers", async () => {
    const user = userEvent.setup();
    const { source: requests, putEvidence } = source([escalation]);
    render(
      <WorkerEscalationCards
        controllers={thread().controllers}
        source={requests}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("radio", { name: /Type your own answer/ }));
    await user.type(screen.getByRole("textbox", { name: "Your answer" }), "Ask me on Monday");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(putEvidence).toHaveBeenCalledExactlyOnceWith(threadId, "Ask me on Monday");
  });

  it("keeps the question and says so when the host did not take the answer", async () => {
    const user = userEvent.setup();
    const { source: requests } = source([escalation], {
      kind: "operation-failed",
      failure: { category: "unavailable", message: "Messages are unavailable on this host." },
    });
    render(
      <WorkerEscalationCards
        controllers={thread().controllers}
        source={requests}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("radio", { name: /Drop it/ }));
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not send that answer.");
    expect(screen.getByText("Drop the staging table?")).toBeInTheDocument();
  });

  it("leaves a running turn's own question to the thread, also just after it was answered", async () => {
    const own = question("turn-question", "Which host?");
    const { source: requests } = source([own, escalation]);
    const worker = thread("turn-question");
    render(
      <WorkerEscalationCards
        controllers={worker.controllers}
        source={requests}
        threadId={threadId}
      />,
    );
    expect(await screen.findByText("Drop the staging table?")).toBeInTheDocument();
    expect(screen.queryByText("Which host?")).toBeNull();
    // The turn took the answer; the window's list has not been read again.
    act(() => worker.asks());
    expect(screen.queryByText("Which host?")).toBeNull();
    expect(screen.getAllByRole("region", { name: "Provider question" })).toHaveLength(1);
  });

  it("offers no answer while the host is out of reach", async () => {
    const { source: requests } = source([escalation]);
    render(
      <ThreadConnectionLostContext value={true}>
        <WorkerEscalationCards
          controllers={thread().controllers}
          source={requests}
          threadId={threadId}
        />
      </ThreadConnectionLostContext>,
    );
    expect(await screen.findByText("Drop the staging table?")).toBeInTheDocument();
    for (const choice of screen.getAllByRole("radio")) expect(choice).toBeDisabled();
  });
});
