import type { WaitingAsk } from "@octant/contracts/pending-requests";
import type { AskPresentationState } from "@octant/theme/status-presentation";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  codeApproval,
  codeDecision,
  codeQuestion,
  pendingIds,
  workDecision,
  workLeadQuestion,
} from "../palette/pendingRequests.test-fixtures";
import type { PendingRequestRead } from "../pendingRequests/usePendingRequests";
import { useZenWaitingThreads } from "./zenWaitingThreads";

type ReadyRead = Extract<PendingRequestRead, { readonly status: "ready" }>;

const listed = (given: Partial<ReadyRead>): ReadyRead => ({
  status: "ready",
  read: 1,
  requests: [],
  asks: [],
  workflowQuestions: [],
  lostOfferModes: new Set(),
  ...given,
});

const tool = (threadId: string): WaitingAsk =>
  ({
    kind: "tool-approval",
    askId: "00000000-0000-4000-8000-000000000981",
    mode: "chat",
    threadId,
    threadTitle: "Trip plan",
    requestedAt: "2026-12-28T09:00:00.000Z",
    text: "Allow read_file from files?",
  }) as unknown as WaitingAsk;

interface Given {
  readonly active?: boolean;
  readonly marked?: ReadonlyMap<string, AskPresentationState>;
  readonly read?: PendingRequestRead | undefined;
}

const waiting = (first: Given) =>
  renderHook(
    ({ active = true, marked = new Map(), read }: Given) =>
      useZenWaitingThreads(active, marked, read),
    { initialProps: first },
  );

describe("the threads that wait, as a Zen desk is told of them", () => {
  it("holds whom the sidebar marks and whom the window's list names, each by what it asks", () => {
    const { result } = waiting({
      marked: new Map([["marked", "user-input"]]),
      read: listed({
        requests: [codeApproval(), workLeadQuestion()],
        asks: [tool(pendingIds.folderlessThread)],
      }),
    });

    expect(result.current).toEqual(
      new Map([
        ["marked", "user-input"],
        [pendingIds.checkoutThread, "approval"],
        [pendingIds.folderThread, "user-input"],
        [pendingIds.folderlessThread, "approval"],
      ]),
    );
  });

  it("gives a thread that asks for both a permission and an answer the question mark", () => {
    const both = { requests: [codeApproval(), codeQuestion()] };
    expect(waiting({ read: listed(both) }).result.current).toEqual(
      new Map([[pendingIds.checkoutThread, "user-input"]]),
    );
    const marked = new Map([[pendingIds.checkoutThread, "user-input"]] as const);
    expect(
      waiting({ marked, read: listed({ requests: [codeApproval()] }) }).result.current,
    ).toEqual(marked);
  });

  it("names no thread for a decision its finished turn left", () => {
    const { result } = waiting({ read: listed({ requests: [codeDecision(), workDecision()] }) });
    expect(result.current.size).toBe(0);
  });

  it("is the same value until what waits is another", () => {
    const { rerender, result } = waiting({ read: listed({ requests: [codeApproval()] }) });
    const first = result.current;

    // Another answer from the host, with the same thread in it and more of it.
    rerender({ marked: new Map(), read: listed({ read: 2, requests: [codeApproval()] }) });
    rerender({ read: listed({ read: 3, requests: [codeApproval(), codeDecision()] }) });
    expect(result.current).toBe(first);

    rerender({ read: listed({ read: 4, requests: [codeQuestion()] }) });
    expect(result.current).toEqual(new Map([[pendingIds.checkoutThread, "user-input"]]));
    rerender({ read: listed({ read: 5 }) });
    expect(result.current.size).toBe(0);
  });

  it("has none while the desk is closed, and takes none from a list that could not be read", () => {
    const marked = new Map([["marked", "approval"]] as const);
    const read = listed({ requests: [codeQuestion()] });
    const { rerender, result } = waiting({ active: false, marked, read });
    const closed = result.current;
    expect(closed.size).toBe(0);
    rerender({ active: false, marked: new Map(marked), read: listed({ asks: [tool("other")] }) });
    expect(result.current).toBe(closed);

    rerender({ marked, read: { ...read, unavailable: true } });
    expect(result.current).toEqual(marked);
    rerender({ marked, read: { status: "loading" } });
    expect(result.current).toEqual(marked);
  });
});
