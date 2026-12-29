import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { codeDecision, pendingIds } from "../palette/pendingRequests.test-fixtures";
import { ThreadConnectionLostContext } from "../transcript/ThreadConnectionNotice";
import {
  CoordinatorWorkerAskRows,
  CoordinatorWorkerRequests,
  retainedWorkerAsks,
  type CoordinatorWorker,
  type CoordinatorWorkerRequestSource,
} from "./CoordinatorWorkerRequests";

const requestedAt = new Date(Date.now() - 3 * 60_000).toISOString();

function approval(threadId: string, threadTitle: string, approvalId: string): ThreadPendingRequest {
  return {
    mode: "code",
    kind: "approval",
    projectId: "project-code",
    threadId,
    threadTitle,
    text: `Run: bun run test (${approvalId})`,
    approves: "tool-call",
    requestedAt,
    answer: { threadId, checkoutId: "checkout-1", approvalId },
  } as unknown as ThreadPendingRequest;
}

const workerApproval = approval("worker-1", "Fix the parser", "approval-1");
const secondWorkerQuestion = {
  mode: "code",
  kind: "question",
  projectId: "project-code",
  threadId: "worker-2",
  threadTitle: "Write the docs",
  text: "Which page should change?",
  options: [{ label: "Guide" }, { label: "Reference" }],
  requestedAt,
  answer: { threadId: "worker-2", checkoutId: "checkout-2", requestId: "input-1" },
} as unknown as ThreadPendingRequest;
const unrelatedApproval = approval("other-thread", "Someone else's thread", "approval-9");

const workers: ReadonlyArray<CoordinatorWorker> = [
  { threadId: "worker-1", title: "Fix the parser" },
  { threadId: "worker-2", title: "Write the docs" },
];

function reader(
  ...reads: ReadonlyArray<ReadonlyArray<ThreadPendingRequest>>
): PendingRequestClient {
  let index = 0;
  return {
    list: vi.fn(async () => {
      const requests = reads[Math.min(index, reads.length - 1)] ?? [];
      index += 1;
      return { requests, truncated: false };
    }),
  };
}

function clients() {
  return {
    folderlessThreadClient: { execute: vi.fn(async () => ({})) },
    checkoutThreadClient: {
      executeOperation: vi.fn(async () => ({ kind: "operation-accepted" })),
      putEvidence: vi.fn(async () => ({ evidenceId: "evidence-1" })),
    },
    workRequestClient: { execute: vi.fn(async () => ({})) },
    folderTurnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" })) },
  };
}

function source(
  pendingRequestClient: PendingRequestClient,
  answerClients: ReturnType<typeof clients>,
): CoordinatorWorkerRequestSource {
  return {
    pendingRequestClient,
    answerClients: answerClients as never,
    feedRevision: 0,
    settings: {},
    workspace: {},
    modes: ["code"],
  };
}

describe("the card above a coordinator's composer listing its workers' requests", () => {
  it("names the worker, opens it, and answers its approval through the worker's own command", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    const onOpenWorker = vi.fn();
    render(
      <CoordinatorWorkerRequests
        source={source(reader([unrelatedApproval, workerApproval, codeDecision()]), answerClients)}
        workers={[...workers, { threadId: pendingIds.checkoutThread, title: "Decide the release" }]}
        onOpenWorker={onOpenWorker}
      />,
    );
    const region = await screen.findByRole("group", { name: "Worker requests" });
    expect(within(region).getByText("A worker needs your input")).toBeInTheDocument();
    expect(within(region).getByText("Fix the parser")).toBeInTheDocument();
    expect(within(region).getByText("Run: bun run test (approval-1)")).toBeInTheDocument();
    // Another thread's request and a finished turn's decision are not the worker waiting.
    expect(within(region).queryByText(/approval-9/)).toBeNull();
    expect(within(region).queryByRole("group", { name: "Pending worker requests" })).toBeNull();

    await user.click(within(region).getByRole("button", { name: "Open worker" }));
    expect(onOpenWorker).toHaveBeenCalledExactlyOnceWith({
      threadId: "worker-1",
      title: "Fix the parser",
    });

    await user.click(within(region).getByRole("button", { name: "Allow once" }));
    expect(answerClients.checkoutThreadClient.executeOperation).toHaveBeenCalledExactlyOnceWith({
      kind: "answer-provider-approval",
      operationId: expect.any(String),
      threadId: "worker-1",
      checkoutId: "checkout-1",
      approvalId: "approval-1",
      decision: "approved",
    });
  });

  it("keeps several workers' requests on one card, one at a time, each naming its worker", async () => {
    const user = userEvent.setup();
    const onOpenWorker = vi.fn();
    render(
      <CoordinatorWorkerRequests
        source={source(reader([workerApproval, secondWorkerQuestion]), clients())}
        workers={workers}
        onOpenWorker={onOpenWorker}
      />,
    );
    const choices = await screen.findByRole("group", { name: "Pending worker requests" });
    expect(screen.getAllByRole("group", { name: "Worker requests" })).toHaveLength(1);
    await user.click(within(choices).getByRole("button", { name: "Request 2" }));
    expect(screen.getByText("Which page should change?")).toBeInTheDocument();
    expect(screen.getByText("Write the docs")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open worker" }));
    expect(onOpenWorker).toHaveBeenCalledExactlyOnceWith({
      threadId: "worker-2",
      title: "Write the docs",
    });
  });

  it("shows the refusal when the worker's turn no longer takes the answer", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    answerClients.checkoutThreadClient.executeOperation.mockResolvedValueOnce({
      kind: "provider-turn-state",
      operationId: "operation-1",
      state: "failed",
    } as never);
    const client = reader([workerApproval]);
    render(
      <CoordinatorWorkerRequests
        source={source(client, answerClients)}
        workers={workers}
        onOpenWorker={vi.fn()}
      />,
    );
    const region = await screen.findByRole("group", { name: "Worker requests" });
    await user.click(within(region).getByRole("button", { name: "Allow once" }));
    expect(await within(region).findByRole("status")).toHaveTextContent(
      "The answer was not delivered. The turn changed since it asked.",
    );
    await waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
  });

  it("offers no answer while the thread's host connection is lost", async () => {
    const answerClients = clients();
    render(
      <ThreadConnectionLostContext.Provider value>
        <CoordinatorWorkerRequests
          source={source(reader([workerApproval]), answerClients)}
          workers={workers}
          onOpenWorker={vi.fn()}
        />
      </ThreadConnectionLostContext.Provider>,
    );
    const region = await screen.findByRole("group", { name: "Worker requests" });
    expect(within(region).getByText("Reconnect to answer this request.")).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(within(region).getByRole("button", { name: "Open worker" })).toBeEnabled();
  });

  it("lists nothing when no worker is waiting", async () => {
    const client = reader([unrelatedApproval]);
    const { container } = render(
      <CoordinatorWorkerRequests
        source={source(client, clients())}
        workers={workers}
        onOpenWorker={vi.fn()}
      />,
    );
    await waitFor(() => expect(client.list).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});

describe("a coordinator's thread view showing its workers' requests as rows", () => {
  it("names the worker in a row, answers through the worker's own command, and reads the outcome once settled", async () => {
    const user = userEvent.setup();
    const answerClients = clients();
    const client = reader(
      [unrelatedApproval, workerApproval, secondWorkerQuestion],
      [secondWorkerQuestion],
    );
    render(
      <CoordinatorWorkerAskRows
        source={source(client, answerClients)}
        workers={workers}
        onOpenWorker={vi.fn()}
      />,
    );
    const rows = await screen.findByRole("region", { name: "Workers' requests" });
    const approvalRow = within(rows).getByRole("group", {
      name: "Fix the parser is waiting for you",
    });
    expect(within(approvalRow).getByText("Run: bun run test (approval-1)")).toBeInTheDocument();
    expect(
      within(rows).getByRole("group", { name: "Write the docs is waiting for you" }),
    ).toBeInTheDocument();
    expect(within(rows).queryByText(/approval-9/)).toBeNull();

    await user.click(within(approvalRow).getByRole("button", { name: "Allow once" }));
    expect(answerClients.checkoutThreadClient.executeOperation).toHaveBeenCalledExactlyOnceWith({
      kind: "answer-provider-approval",
      operationId: expect.any(String),
      threadId: "worker-1",
      checkoutId: "checkout-1",
      approvalId: "approval-1",
      decision: "approved",
    });
    expect(await within(approvalRow).findByRole("status")).toHaveTextContent("Allowed here");
    expect(within(approvalRow).queryByRole("button", { name: "Allow once" })).toBeNull();
  });

  it("keeps only the 12 most recent settled requests once 20 have settled, on screen and in storage", async () => {
    const asks = Array.from({ length: 20 }, (_, index) =>
      approval("worker-1", "Fix the parser", `approval-${String(index + 1)}`),
    );
    const client = reader(asks, []);
    const first = source(client, clients());
    const { rerender } = render(
      <CoordinatorWorkerAskRows source={first} workers={workers} onOpenWorker={vi.fn()} />,
    );
    const rows = await screen.findByRole("region", { name: "Workers' requests" });
    await waitFor(() => expect(within(rows).getAllByRole("group")).toHaveLength(20));
    // A change-feed signal brings the read in which every request has left.
    rerender(
      <CoordinatorWorkerAskRows
        source={{ ...first, feedRevision: 1 }}
        workers={workers}
        onOpenWorker={vi.fn()}
      />,
    );
    await waitFor(() => expect(within(rows).getAllByRole("group")).toHaveLength(12));
    expect(within(rows).queryByText("Run: bun run test (approval-8)")).toBeNull();
    expect(within(rows).getByText("Run: bun run test (approval-9)")).toBeInTheDocument();

    const seen = new Map(asks.map((ask, index) => [String(index), ask]));
    const kept = retainedWorkerAsks(seen, new Set());
    expect([...kept.keys()]).toEqual(Array.from({ length: 12 }, (_, index) => String(index + 8)));
    expect(retainedWorkerAsks(kept, new Set(["0"]))).toBe(kept);
  });
});
