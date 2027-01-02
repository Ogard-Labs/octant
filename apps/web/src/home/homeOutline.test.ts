import { describe, expect, it, vi } from "vitest";
import { workApproval } from "../palette/pendingRequests.test-fixtures";
import type { SharedPendingRequestRead } from "../pendingRequests/usePendingRequests";
import { homeOutline, PROMISED_ROWS, waitingRequestCount } from "./homeOutline";

type ReadyRead = Extract<SharedPendingRequestRead["read"], { readonly status: "ready" }>;

function answered(overrides: Partial<ReadyRead> = {}): SharedPendingRequestRead {
  return {
    read: {
      status: "ready",
      requests: [],
      workflowQuestions: [],
      asks: [],
      lostOfferModes: new Set(),
      read: 1,
      ...overrides,
    },
    refresh: vi.fn(),
  };
}

const UNREAD: SharedPendingRequestRead = { read: { status: "loading" }, refresh: vi.fn() };

function outline(
  overrides: Partial<Parameters<typeof homeOutline>[0]> = {},
): ReturnType<typeof homeOutline> {
  return homeOutline({
    counts: { needYou: 0, working: 0, finished: 0 },
    otherComputerAsks: [],
    pendingRequestRead: answered(),
    settings: undefined,
    ...overrides,
  });
}

describe("what Home's outline promises", () => {
  it("holds a place only for what waits, works and finished, at as many rows as there are", () => {
    const counts = { needYou: 1, working: 9, finished: 2 };
    expect(outline({ counts, pendingRequestRead: UNREAD })).toEqual({
      counts,
      requests: undefined,
      sections: [
        { id: "needs-you", rows: 1, width: "full" },
        { id: "working-now", rows: PROMISED_ROWS, width: "full" },
        { id: "finished", rows: 2, width: "full" },
      ],
    });
    expect(outline().sections).toEqual([]);
  });

  it("promises no request for an Inbox count that holds assigned work, before the list answers", () => {
    const counts = { needYou: 4, includesNonThreads: true, working: 0, finished: 0 };
    expect(outline({ counts, pendingRequestRead: UNREAD }).sections).toEqual([]);
    expect(
      outline({ counts, pendingRequestRead: answered({ requests: [workApproval()] }) }).sections,
    ).toEqual([{ id: "needs-you", rows: 1, width: "full" }]);
  });

  it("keeps the place of a request no listed thread waits on", () => {
    // A decision can wait after its thread has gone idle, and the count of
    // threads then says nobody needs an answer.
    expect(
      outline({ pendingRequestRead: answered({ requests: [workApproval()] }) }).sections,
    ).toEqual([{ id: "needs-you", rows: 1, width: "full" }]);
  });

  it("follows the person's order and leaves out a section they hid or put beside the work", () => {
    const counts = { needYou: 1, working: 1, finished: 0 };
    const homeCards = {
      order: [],
      visibility: [],
      sections: [
        { id: "working-now", column: "main" as const, width: "half" as const },
        { id: "needs-you", column: "side" as const },
      ],
    };
    const settings = {
      homeCards,
      userProfile: { displayName: "Ada Lovelace" },
    } as unknown as Parameters<typeof homeOutline>[0]["settings"];
    expect(outline({ counts, settings }).sections).toEqual([
      { id: "working-now", rows: 1, width: "half" },
    ]);
    // The outline greets by the name the page will.
    expect(outline({ counts, settings }).displayName).toBe("Ada Lovelace");
  });
});

describe("how many requests the window can list", () => {
  it("says nothing while the list is unread or was refused", () => {
    expect(waitingRequestCount(UNREAD)).toBeUndefined();
    expect(waitingRequestCount(answered({ unavailable: true }))).toBeUndefined();
  });

  const ask = { hostId: "studio", computer: "Studio", request: workApproval(), readOnly: false };
  const waiting = { hostId: "studio", computer: "Studio", threadId: "thread", title: "Thread" };

  it("adds what the person's other computers hold", () => {
    const elsewhere = { otherComputerAsks: [ask], pairedWaiting: [waiting] };
    expect(waitingRequestCount(answered({ requests: [workApproval()] }), elsewhere)).toBe(3);
    expect(waitingRequestCount(undefined, elsewhere)).toBe(2);
  });

  it("adds the threads here that wait with no request in the window's list", () => {
    const thread = { source: "code", threadId: "elsewhere", title: "Elsewhere" } as const;
    const unlistedWaiting = [{ ...thread, reason: "approval-required" as const }];
    expect(waitingRequestCount(answered({ requests: [workApproval()] }), { unlistedWaiting })).toBe(
      2,
    );
  });

  it("does not count a request kept from a computer that no longer answers", () => {
    const otherComputerAsks = [{ ...ask, readOnly: true }];
    expect(waitingRequestCount(answered(), { otherComputerAsks })).toBe(0);
    expect(outline({ otherComputerAsks }).sections).toEqual([]);
  });

  it("does not say that nothing waits while a computer could not be asked", () => {
    const pairedRequestsUnavailable = true;
    expect(waitingRequestCount(answered(), { pairedRequestsUnavailable })).toBeUndefined();
    expect(
      waitingRequestCount(answered({ requests: [workApproval()] }), { pairedRequestsUnavailable }),
    ).toBe(1);
  });
});
